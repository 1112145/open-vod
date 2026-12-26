# Native apps

An app for iOS or Android plays a video with the player of the system. It needs no iframe and no embed token.

1. The app asks **your** server for a video.
2. Your server checks that this person may watch it, and creates a playback session with an [API key](admin-guide.md#api-keys) of the scope `playback`. The key never goes into the app: anyone can take an app apart.
3. The app gives the address in the answer to its player.

```sh
curl -X POST https://api.vod.example.com/v1/videos/VIDEO_ID/playback-sessions \
  -H "Authorization: Bearer $OPEN_VOD_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"viewerId": "u-42", "watermark": "dana@example.com", "expiresIn": 14400}'
```

```json
{
  "session": {
    "id": "0197a3c2-…",
    "token": "…",
    "manifestUrl": "https://api.vod.example.com/play/…/master.m3u8?token=…",
    "keySecret": null,
    "captions": [{ "language": "en", "label": "English", "url": "https://api.vod.example.com/play/…/captions/en.vtt?token=…" }],
    "watermark": "dana@example.com",
    "expiresAt": "2027-01-15T13:30:00.000Z"
  }
}
```

- **Choose `expiresIn` long enough** for the video and some pauses, at most `PLAYBACK_SESSION_MAX_TTL`. A session of an app cannot be extended. When it has expired, playlists and keys answer with 401: ask for a new one, and go on from the same position. With [signed addresses](cdn.md#signed-addresses), the CDN answers segments with 403 then.
- **The watermark is up to your app.** System players do not know it. Draw `watermark` in a view above the player, and move it now and then.
- **Sound in other languages is in the manifest**, as `EXT-X-MEDIA`. AVPlayer and Media3 list it as audio tracks on their own.
- **Captions are WebVTT files next to the stream**, not inside the manifest. With Media3, add each one as a `SubtitleConfiguration` of the media item. AVPlayer has no way to add files, so draw them in your own view.
- **When the viewer closes the video**, your server can end the session with `DELETE /v1/playback-sessions/:id`. That matters when the library limits how many players one viewer may have open.

- **For the [analytics](admin-guide.md#analytics)**, a view counts by itself when the player loads its first key. Only your app knows the watch time. Send the totals of the session every 30 seconds, at a pause and at the end:

  ```sh
  curl -X POST https://api.vod.example.com/play/sessions/progress \
    -d '{"sessionToken": "…", "video": "VIDEO_ID", "watchedSeconds": 95.5, "loadedBytes": null, "height": 720}'
  ```

  `sessionToken` is `token` in the answer above. `loadedBytes` is what the player loaded. With `null`, open-vod estimates it from the `height` of the picture.

The examples below are not part of the automated tests. What the tests do check is that FFmpeg, which reads HLS like these players, plays `manifestUrl`.

## iOS

```swift
import AVKit

let player = AVPlayer(url: session.manifestUrl)
let controller = AVPlayerViewController()
controller.player = player
present(controller, animated: true) { player.play() }
```

## Android

With Media3, and `androidx.media3:media3-exoplayer-hls` in the dependencies:

```kotlin
val player = ExoPlayer.Builder(context).build()
player.setMediaItem(MediaItem.fromUri(session.manifestUrl))
player.prepare()
player.play()
```

## Strict mode

In [strict mode](security.md#strict-mode) the key server does not send the key itself, but one that is encrypted for this session. System players expect the plain key, so with the code above the video does not play. Your app has to load the keys itself and unwrap them with `keySecret`, which is then set in the answer.

A wrapped key has 44 bytes: 12 bytes of IV, the encrypted key of 16 bytes and a tag of 16 bytes. It is encrypted with AES-256-GCM. `keySecret` is the AES key in Base64.

This makes the key harder to get at, not impossible: someone who takes the running app apart can read it.

### Android

Media3 asks for a data source of the type `C.DATA_TYPE_DRM` for keys, so only that one has to change:

```kotlin
/** Loads a wrapped key, and hands out the plain one. */
class UnwrappingDataSource(
    private val upstream: DataSource,
    private val secret: ByteArray,
) : DataSource {
    private var plain: ByteArrayDataSource? = null

    override fun open(dataSpec: DataSpec): Long {
        val wrapped = try {
            upstream.open(dataSpec)
            DataSourceUtil.readToEnd(upstream)
        } finally {
            upstream.close()
        }
        val key = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(secret, "AES"),
                GCMParameterSpec(128, wrapped, 0, 12),
            )
            cipher.doFinal(wrapped, 12, wrapped.size - 12)
        } catch (error: GeneralSecurityException) {
            throw IOException(error)
        }
        return ByteArrayDataSource(key).also { plain = it }.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int) =
        plain!!.read(buffer, offset, length)

    override fun getUri(): Uri? = plain?.uri
    override fun addTransferListener(listener: TransferListener) = upstream.addTransferListener(listener)
    override fun close() {
        plain?.close()
        plain = null
    }
}

val secret = Base64.decode(session.keySecret, Base64.DEFAULT)
val http = DefaultHttpDataSource.Factory()
val source = HlsMediaSource.Factory(
    HlsDataSourceFactory { type ->
        val loader = http.createDataSource()
        if (type == C.DATA_TYPE_DRM) UnwrappingDataSource(loader, secret) else loader
    },
).createMediaSource(MediaItem.fromUri(session.manifestUrl))
player.setMediaSource(source)
```

### iOS

`AVPlayer` only lets an app load something itself when its address has a scheme that the system does not know. So the app loads the playlists too, and changes that scheme in the addresses of playlists and keys. Segments still come straight from the CDN.

```swift
import AVFoundation
import CryptoKit

final class StrictModeLoader: NSObject, AVAssetResourceLoaderDelegate {
    static let scheme = "openvod"
    private let secret: SymmetricKey

    init(keySecret: String) {
        secret = SymmetricKey(data: Data(base64Encoded: keySecret)!)
    }

    static func hide(_ url: URL) -> URL {
        URL(string: url.absoluteString.replacingOccurrences(of: "https://", with: "\(scheme)://"))!
    }

    func resourceLoader(
        _ loader: AVAssetResourceLoader,
        shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest
    ) -> Bool {
        guard let hidden = request.request.url, hidden.scheme == Self.scheme,
              var parts = URLComponents(url: hidden, resolvingAgainstBaseURL: false)
        else { return false }
        parts.scheme = "https"
        let url = parts.url!
        Task {
            do {
                let (body, response) = try await URLSession.shared.data(from: url)
                guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                    throw URLError(.userAuthenticationRequired)
                }
                let isKey = url.path.hasPrefix("/keys/")
                let data = isKey ? try unwrap(body) : rewrite(body)
                if !isKey {
                    request.contentInformationRequest?.contentType = "public.m3u-playlist"
                }
                request.contentInformationRequest?.contentLength = Int64(data.count)
                request.dataRequest?.respond(with: data)
                request.finishLoading()
            } catch {
                request.finishLoading(with: error)
            }
        }
        return true
    }

    private func unwrap(_ wrapped: Data) throws -> Data {
        try AES.GCM.open(AES.GCM.SealedBox(combined: wrapped), using: secret)
    }

    /// Playlists and keys come from the API, segments from elsewhere.
    private func rewrite(_ playlist: Data) -> Data {
        let api = "https://api.vod.example.com/"
        let text = String(decoding: playlist, as: UTF8.self)
        return Data(text.replacingOccurrences(of: api, with: "\(Self.scheme)://api.vod.example.com/").utf8)
    }
}

let loader = StrictModeLoader(keySecret: session.keySecret!)  // Keep it as long as the player.
let asset = AVURLAsset(url: StrictModeLoader.hide(session.manifestUrl))
asset.resourceLoader.setDelegate(loader, queue: .main)
let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
```

AirPlay does not work this way, because the other device would have to load the keys. If that is too much work, use strict mode only for libraries that are watched on the web, and another library for the app.
