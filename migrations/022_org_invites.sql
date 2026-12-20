-- Co-organizers invited by email who haven't signed in yet. On sign-in with a
-- verified matching email they become org_members rows and the invite goes
-- (src/lib/org-members.ts). One pending invite per org and email, any case.
CREATE TABLE org_invites (
    id BIGSERIAL PRIMARY KEY,
    org_id BIGINT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    invited_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX org_invites_org_email ON org_invites (org_id, lower(email));
