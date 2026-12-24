-- Roles that apply to one library. A "member" has only these; owners and editors have a role in
-- every library, and may have a stronger one here.
CREATE TABLE library_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  library_id UUID NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor')),
  PRIMARY KEY (user_id, library_id)
);

CREATE INDEX library_roles_library_id_idx ON library_roles (library_id);

ALTER TABLE users
  DROP CONSTRAINT users_role_check,
  ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'editor', 'member'));

ALTER TABLE invitations
  DROP CONSTRAINT invitations_role_check,
  ADD CONSTRAINT invitations_role_check CHECK (role IN ('owner', 'editor', 'member')),
  -- Library ID to role.
  ADD COLUMN library_roles JSONB NOT NULL DEFAULT '{}'::jsonb;
