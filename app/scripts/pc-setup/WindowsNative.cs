using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace TcfConnect.PcSetup {
    public static class WindowsNative {
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        struct NetworkResource {
            public int Scope, Type, DisplayType, Usage;
            public string Local, Remote, Comment, Provider;
        }
        [DllImport("mpr.dll", CharSet=CharSet.Unicode)]
        static extern int WNetAddConnection2(ref NetworkResource resource, string password, string user, int flags);
        [DllImport("mpr.dll", CharSet=CharSet.Unicode)]
        static extern int WNetCancelConnection2(string name, int flags, bool force);
        public static void Map(string letter, string path, string user, string password) {
            var resource = new NetworkResource {Type=letter == null ? 0 : 1,Local=letter,Remote=path};
            int code = WNetAddConnection2(ref resource,password,user,letter==null ? 0 : 1);
            if (code!=0) throw new Win32Exception(code, "Cannot connect " + path + " (" + code + ").");
        }
        public static void Disconnect(string name) {
            int code = WNetCancelConnection2(name,1,true);
            if (code!=0 && code!=2250) throw new Win32Exception(code);
        }

        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredEnumerate(string filter,int flags,out int count,out IntPtr list);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredDelete(string target,int type,int flags);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool CredWrite(ref Credential credential,int flags);
        [DllImport("advapi32.dll")] static extern void CredFree(IntPtr buffer);
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
        struct Credential {
            public int Flags,Type;
            public string Target,Comment;
            public long LastWritten;
            public int BlobSize;
            public IntPtr Blob;
            public int Persist,Attributes;
            public IntPtr AttributePtr;
            public string Alias,User;
        }
        public static void SaveNetworkLogin(string host,string user,string password) {
            IntPtr secret=Marshal.StringToCoTaskMemUni(password);
            try {
                var record=new Credential {Type=2,Target=host,User=user,Blob=secret,BlobSize=password.Length*2,Persist=2};
                if(!CredWrite(ref record,0)) throw new Win32Exception(Marshal.GetLastWin32Error());
            } finally { Marshal.ZeroFreeCoTaskMemUnicode(secret); }
        }
        public static void ClearCredentials() {
            int count; IntPtr list;
            if(!CredEnumerate(null,0,out count,out list)) {
                int error=Marshal.GetLastWin32Error();
                if(error==1168) return;
                throw new Win32Exception(error);
            }
            try {
                for(int i=0;i<count;i++) {
                    var record=(Credential)Marshal.PtrToStructure(Marshal.ReadIntPtr(list,i*IntPtr.Size),typeof(Credential));
                    if(!CredDelete(record.Target,record.Type,0)) throw new Win32Exception(Marshal.GetLastWin32Error());
                }
            } finally { CredFree(list); }
        }

        [DllImport("wlanapi.dll")] static extern int WlanOpenHandle(int version,IntPtr reserved,out int negotiated,out IntPtr handle);
        [DllImport("wlanapi.dll")] static extern int WlanCloseHandle(IntPtr handle,IntPtr reserved);
        [DllImport("wlanapi.dll")] static extern int WlanEnumInterfaces(IntPtr handle,IntPtr reserved,out IntPtr list);
        [DllImport("wlanapi.dll")] static extern void WlanFreeMemory(IntPtr pointer);
        [DllImport("wlanapi.dll",CharSet=CharSet.Unicode)]
        static extern int WlanSetProfile(IntPtr handle,ref Guid id,int flags,string xml,string security,bool overwrite,IntPtr reserved,out int reason);
        [DllImport("wlanapi.dll")] static extern int WlanGetProfileList(IntPtr handle,ref Guid id,IntPtr reserved,out IntPtr list);
        [DllImport("wlanapi.dll",CharSet=CharSet.Unicode)] static extern int WlanDeleteProfile(IntPtr handle,ref Guid id,string name,IntPtr reserved);
        public static void ClearWifiProfiles() {
            int version; IntPtr handle,list;
            int result=WlanOpenHandle(2,IntPtr.Zero,out version,out handle);
            if(result==1062) throw new InvalidOperationException("Start WLAN AutoConfig to clear saved Wi-Fi profiles.");
            if(result!=0) throw new Win32Exception(result);
            try {
                result=WlanEnumInterfaces(handle,IntPtr.Zero,out list);
                if(result!=0) throw new Win32Exception(result);
                try {
                    for(int i=0;i<Marshal.ReadInt32(list);i++) {
                        Guid id=(Guid)Marshal.PtrToStructure(IntPtr.Add(list,8+i*532),typeof(Guid));
                        IntPtr profiles;
                        result=WlanGetProfileList(handle,ref id,IntPtr.Zero,out profiles);
                        if(result!=0) throw new Win32Exception(result);
                        try {
                            for(int j=0;j<Marshal.ReadInt32(profiles);j++) {
                                string name=Marshal.PtrToStringUni(IntPtr.Add(profiles,8+j*516));
                                result=WlanDeleteProfile(handle,ref id,name,IntPtr.Zero);
                                if(result!=0) throw new Win32Exception(result);
                            }
                        } finally { WlanFreeMemory(profiles); }
                    }
                } finally { WlanFreeMemory(list); }
            } finally { WlanCloseHandle(handle,IntPtr.Zero); }
        }
        public static void SetWifiProfile(string xml) {
            int version; IntPtr handle,list;
            int result=WlanOpenHandle(2,IntPtr.Zero,out version,out handle);
            if(result!=0) throw new Win32Exception(result);
            try {
                result=WlanEnumInterfaces(handle,IntPtr.Zero,out list);
                if(result!=0) throw new Win32Exception(result);
                try {
                    if(Marshal.ReadInt32(list)<1) throw new InvalidOperationException("No Wi-Fi adapter.");
                    Guid id=(Guid)Marshal.PtrToStructure(IntPtr.Add(list,8),typeof(Guid));
                    int reason;
                    result=WlanSetProfile(handle,ref id,2,xml,null,true,IntPtr.Zero,out reason);
                    if(result!=0) throw new Win32Exception(result,"Wi-Fi profile rejected: "+reason);
                } finally { WlanFreeMemory(list); }
            } finally { WlanCloseHandle(handle,IntPtr.Zero); }
        }

        [StructLayout(LayoutKind.Sequential)]
        struct UniqueProcess { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Started; }
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
        struct LockInfo {
            public UniqueProcess Process;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string App;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string Service;
            public int Type,Status,Session,Restartable;
        }
        [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmStartSession(out uint session,int flags,StringBuilder key);
        [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)] static extern int RmRegisterResources(uint session,uint count,string[] files,uint apps,IntPtr processes,uint services,IntPtr names);
        [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint session,out uint needed,ref uint count,[In,Out] LockInfo[] info,ref uint reasons);
        [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
        public static int[] LockingProcesses(string file) {
            uint session;
            int status=RmStartSession(out session,0,new StringBuilder(33));
            if(status!=0) throw new Win32Exception(status);
            try {
                status=RmRegisterResources(session,1,new[]{file},0,IntPtr.Zero,0,IntPtr.Zero);
                if(status!=0) throw new Win32Exception(status);
                uint needed,count=0,reasons=0;
                status=RmGetList(session,out needed,ref count,null,ref reasons);
                if(status==0) return new int[0];
                if(status!=234) throw new Win32Exception(status);
                count=needed; var result=new LockInfo[count];
                status=RmGetList(session,out needed,ref count,result,ref reasons);
                if(status!=0) throw new Win32Exception(status);
                var pids=new List<int>();
                for(var i=0;i<count;i++) {
                    if(result[i].Type==1000) throw new InvalidOperationException("A critical Windows process holds this file.");
                    pids.Add(result[i].Process.Pid);
                }
                return pids.ToArray();
            } finally { RmEndSession(session); }
        }
    }
}
