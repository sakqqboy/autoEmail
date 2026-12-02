-- Preserve existing HR/IT workflow access as editable bindings. Functional
-- modules are separate from an organization's department names or hierarchy.
ALTER TABLE workspace_access_bindings DROP CONSTRAINT workspace_access_bindings_target_type_check;
ALTER TABLE workspace_access_bindings ADD CONSTRAINT workspace_access_binding_target_check
 CHECK (target_type IN ('EVERYONE','EMPLOYEE','SOURCE_ROLE','POSITION','UNIT','SUBTREE','FUNCTION'));
INSERT INTO workspace_access_profiles(id,name,attendance_scope,grants)
 VALUES('directory-support','Directory support','SELF','{"syncDirectory":true}');
INSERT INTO workspace_access_bindings(id,profile_id,target_type,target_id) VALUES
 ('functional-hr','people','FUNCTION','hr'),
 ('functional-it','directory-support','FUNCTION','it');
