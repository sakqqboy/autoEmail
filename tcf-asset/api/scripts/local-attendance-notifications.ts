import pg from 'pg'

// Local-only DDL, deliberately outside the Production schema migrations.
export const localAttendanceNotificationSql=`
CREATE OR REPLACE FUNCTION notify_local_attendance_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('tcf_local_attendance_changed','changed');
 RETURN NULL;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='local_attendance_scan_changed' AND tgrelid='terminal_scans'::regclass) THEN
  CREATE TRIGGER local_attendance_scan_changed AFTER INSERT ON terminal_scans FOR EACH ROW EXECUTE FUNCTION notify_local_attendance_changed();
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='local_attendance_profile_changed' AND tgrelid='workspace_employee_profiles'::regclass) THEN
  CREATE TRIGGER local_attendance_profile_changed AFTER INSERT OR UPDATE ON workspace_employee_profiles FOR EACH ROW EXECUTE FUNCTION notify_local_attendance_changed();
 END IF;
END $$;`

export async function installLocalAttendanceNotifications(ownerUrl:string,sharedDevelopment=false){
 const url=new URL(ownerUrl)
 const databases=sharedDevelopment?['/tcf_asset']:['/tcf_attendance_local','/tcf_attendance_dev']
 if(url.hostname!=='127.0.0.1'||url.port!=='5440'||!databases.includes(url.pathname))throw new Error('Attendance notifications require an explicitly selected Local development database.')
 const client=new pg.Client({connectionString:url.href,connectionTimeoutMillis:5000})
 await client.connect()
 try{await client.query(localAttendanceNotificationSql)}finally{await client.end()}
}
