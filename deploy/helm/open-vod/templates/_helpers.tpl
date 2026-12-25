{{- define "open-vod.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{/* Labels that find the pods of one part. Call with (dict "root" $ "part" "api"). */}}
{{- define "open-vod.selector" -}}
app.kubernetes.io/name: {{ .root.Chart.Name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .part }}
{{- end -}}

{{- define "open-vod.labels" -}}
{{ include "open-vod.selector" . }}
app.kubernetes.io/version: {{ .root.Values.image.tag | default .root.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version }}
{{- end -}}

{{- define "open-vod.image" -}}
{{- $image := .root.Values.image -}}
{{ printf "%s/open-vod-%s:%s" $image.registry .part ($image.tag | default .root.Chart.AppVersion) }}
{{- end -}}

{{- define "open-vod.secretName" -}}
{{- if .Values.existingSecret -}}
{{- .Values.existingSecret -}}
{{- else -}}
{{- if not .Values.secrets -}}
{{- fail "Set existingSecret to a Secret with DATABASE_URL, KEY_ENCRYPTION_KEY and the storage keys, or set secrets" -}}
{{- end -}}
{{- include "open-vod.fullname" . -}}
{{- end -}}
{{- end -}}

{{/* New settings start new pods. */}}
{{- define "open-vod.podAnnotations" -}}
checksum/config: {{ toJson (list .root.Values.config .root.Values.urls .root.Values.secrets) | sha256sum }}
{{- with .annotations }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{- define "open-vod.envFrom" -}}
- configMapRef:
    name: {{ include "open-vod.fullname" . }}
- secretRef:
    name: {{ include "open-vod.secretName" . }}
{{- end -}}

{{- define "open-vod.containerSecurity" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
{{- end -}}

{{/* Everything that decides on which node a pod runs. */}}
{{- define "open-vod.placement" -}}
{{- with .nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .affinity }}
affinity: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/*
Brings the database up to date before the app starts. Several pods may do this at the same time:
Postgres lets one of them go first, and the others find nothing left to do.
*/}}
{{- define "open-vod.migrate" -}}
- name: migrate
  image: {{ include "open-vod.image" (dict "root" . "part" "api") }}
  imagePullPolicy: {{ .Values.image.pullPolicy }}
  command: [node, apps/api/dist/migrate.js]
  envFrom: {{- include "open-vod.envFrom" . | nindent 4 }}
  securityContext: {{- include "open-vod.containerSecurity" . | nindent 4 }}
{{- end -}}

{{/* The pod of a worker. Call with "root", "part", "pool" and, for those of KEDA, "idleSeconds". */}}
{{- define "open-vod.workerPod" -}}
{{- $root := .root -}}
{{- $pool := .pool -}}
metadata:
  labels: {{- include "open-vod.labels" . | nindent 4 }}
  annotations:
    {{- include "open-vod.podAnnotations" (dict "root" $root "annotations" $pool.podAnnotations) | nindent 4 }}
spec:
  enableServiceLinks: false
  automountServiceAccountToken: false
  terminationGracePeriodSeconds: 30
  {{- with $root.Values.imagePullSecrets }}
  imagePullSecrets: {{- toYaml . | nindent 4 }}
  {{- end }}
  {{- with $pool.runtimeClassName }}
  runtimeClassName: {{ . }}
  {{- end }}
  {{- if .idleSeconds }}
  restartPolicy: Never
  {{- end }}
  securityContext:
    runAsNonRoot: true
    runAsUser: 1000
    runAsGroup: 1000
    fsGroup: 1000
  initContainers: {{- include "open-vod.migrate" $root | nindent 4 }}
  containers:
    - name: worker
      image: {{ include "open-vod.image" (dict "root" $root "part" "worker") }}
      imagePullPolicy: {{ $root.Values.image.pullPolicy }}
      envFrom: {{- include "open-vod.envFrom" $root | nindent 8 }}
      env:
        - name: WORKER_HEALTH_PORT
          value: "3001"
        {{- if .idleSeconds }}
        - name: WORKER_IDLE_EXIT_SECONDS
          value: {{ .idleSeconds | quote }}
        {{- end }}
        {{- range $name, $value := $pool.config }}
        - name: {{ $name }}
          value: {{ $value | quote }}
        {{- end }}
      ports:
        - name: health
          containerPort: 3001
      # A busy worker can take a while to answer. It should not be restarted for that.
      livenessProbe:
        httpGet: { path: /healthz, port: health }
        initialDelaySeconds: 15
        periodSeconds: 20
        timeoutSeconds: 10
        failureThreshold: 6
      securityContext: {{- include "open-vod.containerSecurity" $root | nindent 8 }}
      resources: {{- toYaml $pool.resources | nindent 8 }}
      volumeMounts:
        - name: tmp
          mountPath: /tmp
  volumes:
    - name: tmp
      emptyDir:
        sizeLimit: {{ $pool.tmp.sizeLimit }}
  {{- include "open-vod.placement" $pool | nindent 2 }}
{{- end -}}
