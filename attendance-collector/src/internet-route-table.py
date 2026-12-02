"""Read IPv4 routes, hardware interface flags and ARP cache without sending packets."""
import ctypes
import ipaddress
import json
import socket
import struct

api = ctypes.WinDLL('iphlpapi')
uint32 = ctypes.c_uint32


def table(function, row_size):
    size = uint32()
    if function(None, ctypes.byref(size), False) != 122 or not 4 <= size.value <= 4194304:
        raise OSError('Cannot size interface table')
    buf = ctypes.create_string_buffer(size.value)
    if function(buf, ctypes.byref(size), False) != 0:
        raise OSError('Interface table changed')
    data = buf.raw
    count, = struct.unpack_from('=I', data)
    if len(data) < 4 + count * row_size:
        raise ValueError('Incomplete interface table')
    return (data[4 + i * row_size:4 + (i + 1) * row_size] for i in range(count))


def ipv4(value):
    return socket.inet_ntoa(struct.pack('=I', value))


# MIB_IF_ROW2 prefix through InterfaceAndOperStatusFlags and OperStatus.
class Interface(ctypes.Structure):
    _fields_ = [('luid', ctypes.c_uint64), ('index', uint32), ('guid', ctypes.c_byte * 16),
                ('alias', ctypes.c_wchar * 257), ('description', ctypes.c_wchar * 257),
                ('length', uint32), ('address', ctypes.c_byte * 32), ('permanent', ctypes.c_byte * 32),
                ('mtu', uint32), ('type', uint32), ('tunnel', uint32), ('media', uint32),
                ('medium', uint32), ('access', uint32), ('direction', uint32),
                ('flags', ctypes.c_ubyte), ('oper', uint32), ('remaining', ctypes.c_byte * 2048)]


neighbors = {}
for raw in table(api.GetIpNetTable, 24):
    index, length, mac, address, kind = struct.unpack('=II8sII', raw)
    if length == 6 and kind in (3, 4):
        neighbors[index, ipv4(address)] = mac[:6].hex()

interfaces = {}
gateways = {}
routes = []
for raw in table(api.GetIpForwardTable, 56):
    dest, mask, _, hop, index, kind, _, _, _, metric, *_ = struct.unpack('=14I', raw)
    if kind not in (3, 4):
        continue
    if index not in interfaces:
        entry = Interface()
        entry.index = index
        if api.GetIfEntry2(ctypes.byref(entry)) != 0:
            raise OSError('Interface changed')
        interfaces[index] = entry
    entry = interfaces[index]
    if entry.oper != 1:
        continue
    network = str(ipaddress.IPv4Network((ipv4(dest), ipv4(mask)), strict=False))
    gateway = ipv4(hop) if kind == 4 else '0.0.0.0'
    if network == '0.0.0.0/0' and (index, gateway) in neighbors:
        gateways.setdefault(index, []).append(dict(ip=gateway, mac=neighbors[index, gateway]))
    routes.append(dict(DestinationPrefix=network, NextHop=gateway, InterfaceIndex=index,
                       InterfaceAlias=entry.alias, PhysicalAdapter=bool(entry.flags & 1), RouteMetric=metric))
for route in routes:
    route['Gateways'] = gateways.get(route['InterfaceIndex'], [])
print(json.dumps(routes))
