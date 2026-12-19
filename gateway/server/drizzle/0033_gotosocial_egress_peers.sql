-- A GoToSocial app calls friends' apps through the gateway's egress door, which takes
-- calls only from an app with egress "peers".
UPDATE "services" SET "egress" = 'peers' WHERE "app" = 'gotosocial' AND "egress" = 'none';
