-- HR workflow membership alone did not previously permit junior staff to post
-- announcements. Keep that boundary while making explicit profile grants editable.
UPDATE workspace_access_profiles SET grants=grants-'postAnnouncements' WHERE id='people';
INSERT INTO workspace_access_bindings(id,profile_id,target_type,target_id) VALUES
 ('hr-announcements','announcement','SOURCE_ROLE','HR'),
 ('assistant-hr-announcements','announcement','SOURCE_ROLE','Assistant HR');
