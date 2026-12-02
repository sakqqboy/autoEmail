-- TCG's documented retired names remain read-side aliases. Resolve them before
-- applying editable profile bindings; never substitute a person's job title.
CREATE TABLE workspace_external_role_aliases (
 alias text PRIMARY KEY, code text NOT NULL REFERENCES workspace_external_roles(code)
);
INSERT INTO workspace_external_role_aliases(alias,code) VALUES
 ('Staff','Junior'),('Team Leader','Senior'),('Admin','Management');
GRANT SELECT ON workspace_external_role_aliases TO tcf_asset_app;
