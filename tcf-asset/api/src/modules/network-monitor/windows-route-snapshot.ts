// Development only. Use Windows IP Helper directly; WMI/NetTCPIP startup can
// take longer than an entire sampling interval. No packets or credentials are sent.
// MIB_IPFORWARDROW.dwForwardMetric1 includes the link metric on modern Windows.
export const windowsRouteHelper=String.raw`
import ctypes as c, socket, struct, json, ipaddress
u=c.c_uint32
api=c.WinDLL('iphlpapi')
class Interface(c.Structure):
 _fields_=[('luid',c.c_uint64),('index',u),('guid',c.c_ubyte*16),('alias',c.c_wchar*257),('description',c.c_wchar*257),('addrLen',u),('addr',c.c_ubyte*32),('perm',c.c_ubyte*32),('mtu',u),('type',u),('tunnel',u),('media',u),('medium',u),('access',u),('direction',u),('flags',c.c_ubyte),('oper',u),('rest',c.c_ubyte*2048)]
length=u()
assert api.GetIpForwardTable(None,c.byref(length),False)==122 and 4<=length.value<=4194304
buf=c.create_string_buffer(length.value)
assert api.GetIpForwardTable(buf,c.byref(length),False)==0
pieces=buf.raw;count=struct.unpack_from('=I',pieces)[0]
assert len(pieces)>=4+count*56
routes=[];interfaces={}
for i in range(count):
 r=struct.unpack_from('=14I',pieces,4+i*56)
 ip=lambda n:socket.inet_ntoa(struct.pack('=I',n))
 if not ip(r[0]).startswith('192.168.1.') or r[5] not in (3,4):continue
 prefix=str(ipaddress.IPv4Network((ip(r[0]),ip(r[1])),strict=False))
 idx=r[4]
 if idx not in interfaces:
  row=Interface();row.index=idx
  if api.GetIfEntry2(c.byref(row))!=0:raise RuntimeError('Interface changed')
  interfaces[idx]=(row.alias, bool(row.flags&1),row.oper==1)
 alias,physical,connected=interfaces[idx]
 routes.append(dict(prefix=prefix,index=idx,alias=alias,nextHop='0.0.0.0' if r[5]==3 else ip(r[3]),metric=r[9],alive=connected))
best=u();dest=struct.unpack('=I',socket.inet_aton('192.168.1.1'))[0]
assert api.GetBestInterface(u(dest),c.byref(best))==0
with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
 s.connect(('192.168.1.1',9));source=s.getsockname()[0]
print(json.dumps(dict(routes=routes,links=[dict(index=i,metric=0,connected=v[2]) for i,v in interfaces.items()],adapters=[dict(index=i,physical=v[1]) for i,v in interfaces.items()],bestGatewayIndex=best.value,sourceIp=source)))
`
