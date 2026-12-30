-- EON-F12-008: users saved before company lists existed have no "cos" list.
-- NOT RUN. Written for the owner to decide. The code change does NOT give these users EON any more.
-- Run only if the owner wants these users to keep EON, and then pick the list per user (do not run blindly).
--
-- 1) See who is affected (read only):
SELECT id, json_extract(data, '$.name') AS name, json_extract(data, '$.role') AS role
FROM docs
WHERE col = 'ops' AND deleted = 0 AND json_type(data, '$.cos') IS NULL;
--
-- 2) If the owner wants EON kept for a user, set their company list (replace USER_ID and the list):
-- UPDATE docs
--    SET data = json_set(data, '$.cos', json('["eon","chat","tasks"]')), seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM docs)
--  WHERE col = 'ops' AND id = 'USER_ID' AND deleted = 0;
