import { COMMANDS, USHRT_MAX } from "./constants.js";
import { getPunchLabel, getVerifyModeLabel } from "./attendance.js";
const TCP_PREFIX = Buffer.from([
    0x50, 0x50, 0x82, 0x7d, 0x13, 0x00, 0x00, 0x00,
]);
export function createChecksum(buf) {
    let chksum = 0;
    for (let i = 0; i < buf.length; i += 2) {
        if (i === buf.length - 1) {
            chksum += buf[i];
        }
        else {
            chksum += buf.readUInt16LE(i);
        }
        chksum %= USHRT_MAX;
    }
    return USHRT_MAX - chksum - 1;
}
function buildHeader(command, sessionId, replyId, data) {
    const buf = Buffer.alloc(8 + data.length);
    buf.writeUInt16LE(command, 0);
    buf.writeUInt16LE(0, 2);
    buf.writeUInt16LE(sessionId, 4);
    buf.writeUInt16LE(replyId, 6);
    data.copy(buf, 8);
    buf.writeUInt16LE(createChecksum(buf), 2);
    const nextReplyId = (replyId + 1) % USHRT_MAX;
    buf.writeUInt16LE(nextReplyId, 6);
    return buf;
}
export function createUDPHeader(command, sessionId, replyId, data = "") {
    return buildHeader(command, sessionId, replyId, Buffer.from(data));
}
export function createTCPHeader(command, sessionId, replyId, data = "") {
    const buf = buildHeader(command, sessionId, replyId, Buffer.from(data));
    const prefix = Buffer.from(TCP_PREFIX);
    prefix.writeUInt16LE(buf.length, 4);
    return Buffer.concat([prefix, buf]);
}
export function removeTcpHeader(buf) {
    if (buf.length < 8)
        return buf;
    if (buf.compare(TCP_PREFIX.subarray(0, 4), 0, 4, 0, 4) !== 0)
        return buf;
    return buf.subarray(8);
}
export function decodeUDPHeader(header) {
    return {
        commandId: header.readUIntLE(0, 2),
        checkSum: header.readUIntLE(2, 2),
        sessionId: header.readUIntLE(4, 2),
        replyId: header.readUIntLE(6, 2),
    };
}
export function decodeTCPHeader(header) {
    const recvData = header.subarray(8);
    return {
        commandId: recvData.readUIntLE(0, 2),
        checkSum: recvData.readUIntLE(2, 2),
        sessionId: recvData.readUIntLE(4, 2),
        replyId: recvData.readUIntLE(6, 2),
        payloadSize: header.readUIntLE(4, 2),
    };
}
export function exportErrorMessage(commandValue) {
    for (const [key, value] of Object.entries(COMMANDS)) {
        if (value === commandValue)
            return key;
    }
    return "AN UNKNOWN ERROR";
}
export function assertAckReply(payload, context) {
    if (payload.length < 2) {
        throw new Error(`Invalid device response for ${context}: empty payload (wrong port or not a ZKTeco device?)`);
    }
    const commandId = payload.readUIntLE(0, 2);
    if (commandId === COMMANDS.CMD_ACK_OK)
        return;
    const errorCodes = new Set([
        COMMANDS.CMD_ACK_ERROR,
        COMMANDS.CMD_ACK_ERROR_CMD,
        COMMANDS.CMD_ACK_ERROR_INIT,
        COMMANDS.CMD_ACK_ERROR_DATA,
        COMMANDS.CMD_ACK_UNAUTH,
    ]);
    if (errorCodes.has(commandId)) {
        throw new Error(`Device rejected ${context}: ${exportErrorMessage(commandId)} (check port and device settings)`);
    }
    throw new Error(`Invalid device response for ${context}: expected CMD_ACK_OK, got ${exportErrorMessage(commandId)} (wrong port or not a ZKTeco device?)`);
}
export function checkNotEventTCP(data) {
    try {
        const payload = removeTcpHeader(data);
        const commandId = payload.readUIntLE(0, 2);
        const event = payload.readUIntLE(4, 2);
        return event === COMMANDS.EF_ATTLOG && commandId === COMMANDS.CMD_REG_EVENT;
    }
    catch {
        return false;
    }
}
export function checkNotEventUDP(data) {
    return (decodeUDPHeader(data.subarray(0, 8)).commandId === COMMANDS.CMD_REG_EVENT);
}
function parseTimeToDate(time) {
    const second = time % 60;
    time = (time - second) / 60;
    const minute = time % 60;
    time = (time - minute) / 60;
    const hour = time % 24;
    time = (time - hour) / 24;
    const day = (time % 31) + 1;
    time = (time - (day - 1)) / 31;
    const month = time % 12;
    time = (time - month) / 12;
    const year = time + 2000;
    return new Date(year, month, day, hour, minute, second);
}
function parseHexToTime(hex) {
    return new Date(2000 + hex.readUIntLE(0, 1), hex.readUIntLE(1, 1) - 1, hex.readUIntLE(2, 1), hex.readUIntLE(3, 1), hex.readUIntLE(4, 1), hex.readUIntLE(5, 1));
}
export function decodeDeviceTime(encoded) {
    let t = encoded;
    const second = t % 60;
    t = Math.floor(t / 60);
    const minute = t % 60;
    t = Math.floor(t / 60);
    const hour = t % 24;
    t = Math.floor(t / 24);
    const day = (t % 31) + 1;
    t = Math.floor(t / 31);
    const month = (t % 12) + 1;
    t = Math.floor(t / 12);
    const year = t + 2000;
    return new Date(year, month - 1, day, hour, minute, second);
}
export function encodeDeviceTime(date) {
    return (((date.getFullYear() % 100) * 12 * 31 +
        date.getMonth() * 31 +
        date.getDate() -
        1) *
        (24 * 60 * 60) +
        (date.getHours() * 60 + date.getMinutes()) * 60 +
        date.getSeconds());
}
function readAsciiField(buf, offset, length) {
    return (buf
        .subarray(offset, offset + length)
        .toString("ascii")
        .split("\0")[0] ?? "");
}
export function decodeUserData72(userData) {
    return {
        uid: userData.readUIntLE(0, 2),
        role: userData.readUIntLE(2, 1),
        password: readAsciiField(userData, 3, 8),
        name: readAsciiField(userData, 11, 24),
        cardno: userData.readUIntLE(35, 4),
        userId: readAsciiField(userData, 48, 9),
    };
}
export function decodeUserData28(userData) {
    return {
        uid: userData.readUIntLE(0, 2),
        role: userData.readUIntLE(2, 1),
        name: readAsciiField(userData, 8, 8),
        userId: String(userData.readUIntLE(24, 4)),
    };
}
export function decodeRecordData40(recordData, ip) {
    const status = recordData.readUIntLE(26, 1);
    const punch = recordData.readUIntLE(31, 1);
    return {
        userSn: recordData.readUIntLE(0, 2),
        deviceUserId: readAsciiField(recordData, 2, 24),
        recordTime: parseTimeToDate(recordData.readUInt32LE(27)),
        status,
        statusLabel: getVerifyModeLabel(status),
        punch,
        punchLabel: getPunchLabel(punch),
        ip,
    };
}
export function decodeRecordData16(recordData, ip) {
    const status = recordData.readUIntLE(8, 1);
    const punch = recordData.readUIntLE(9, 1);
    return {
        deviceUserId: recordData.readUIntLE(0, 4),
        recordTime: parseTimeToDate(recordData.readUInt32LE(4)),
        status,
        statusLabel: getVerifyModeLabel(status),
        punch,
        punchLabel: getPunchLabel(punch),
        ip,
    };
}
export function decodeRecordRealTimeLog18(recordData) {
    if (recordData.length >= 12) {
        const userId = recordData.readUInt16LE(8);
        const status = recordData.readUInt8(10);
        const punch = recordData.readUInt8(11);
        const attTime = parseHexToTime(recordData.subarray(12, 18));
        return { userId, attTime, status, punch };
    }
    return {
        userId: recordData.readUIntLE(8, 1),
        attTime: parseHexToTime(recordData.subarray(12, 18)),
    };
}
export function decodeRecordRealTimeLog52(recordData) {
    const payload = removeTcpHeader(recordData);
    const recvData = payload.subarray(8);
    const userId = readAsciiField(recvData, 0, 24);
    const status = recvData.length > 24 ? recvData.readUInt8(24) : undefined;
    const punch = recvData.length > 25 ? recvData.readUInt8(25) : undefined;
    const attTime = parseHexToTime(recvData.subarray(26, 32));
    return { userId, attTime, status, punch };
}
export function parseUsersFromBuffer(data, packetSize, ip) {
    void ip;
    const users = [];
    let userData = data.subarray(4);
    while (userData.length >= packetSize) {
        const user = packetSize === 72
            ? decodeUserData72(userData.subarray(0, packetSize))
            : decodeUserData28(userData.subarray(0, packetSize));
        users.push(user);
        userData = userData.subarray(packetSize);
    }
    return users;
}
export function parseFingerprintTemplatesFromBuffer(data) {
    if (data.length < 4)
        return [];
    let totalSize = data.readInt32LE(0);
    let offset = 4;
    const templates = [];
    while (totalSize > 0 && offset + 6 <= data.length) {
        const size = data.readUInt16LE(offset);
        if (size < 6 || offset + size > data.length)
            break;
        templates.push({
            uid: data.readUInt16LE(offset + 2),
            fingerIndex: data.readUInt8(offset + 4),
            valid: data.readUInt8(offset + 5),
        });
        offset += size;
        totalSize -= size;
    }
    return templates;
}
export function summarizeFingerprintTemplates(templates) {
    const map = new Map();
    for (const template of templates) {
        if (!template.valid)
            continue;
        const indices = map.get(template.uid) ?? [];
        if (!indices.includes(template.fingerIndex)) {
            indices.push(template.fingerIndex);
        }
        map.set(template.uid, indices);
    }
    for (const [uid, indices] of map) {
        indices.sort((a, b) => a - b);
        map.set(uid, indices);
    }
    return map;
}
function writeAsciiField(buf, value, offset, length) {
    const field = Buffer.alloc(length);
    const clean = value.replace(/[^\x00-\x7F]/g, "");
    if (clean.length > 0) {
        Buffer.from(clean, "ascii").copy(field, 0, 0, Math.min(clean.length, length));
    }
    field.copy(buf, offset);
}
export function encodeRecordData40(record) {
    const buf = Buffer.alloc(40);
    buf.writeUInt16LE(record.userSn ?? 0, 0);
    writeAsciiField(buf, String(record.deviceUserId), 2, 24);
    buf.writeUInt8(record.status ?? 0, 26);
    buf.writeUInt32LE(encodeDeviceTime(record.recordTime), 27);
    buf.writeUInt8(record.punch ?? 0, 31);
    buf[35] = 0xff;
    return buf;
}
export function encodeRecordData16(record) {
    const buf = Buffer.alloc(16);
    const userId = Number(record.deviceUserId);
    buf.writeUInt32LE(Number.isNaN(userId) ? 0 : userId, 0);
    buf.writeUInt32LE(encodeDeviceTime(record.recordTime), 4);
    buf.writeUInt8(record.status ?? 0, 8);
    buf.writeUInt8(record.punch ?? 0, 9);
    return buf;
}
export function encodeAttendancesBuffer(records, packetSize) {
    const body = Buffer.concat(records.map((record) => packetSize === 40 ? encodeRecordData40(record) : encodeRecordData16(record)));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length, 0);
    return Buffer.concat([header, body]);
}
export function parseAttendancesFromBuffer(data, packetSize, ip) {
    const records = [];
    let recordData = data.subarray(4);
    while (recordData.length >= packetSize) {
        const record = packetSize === 40
            ? decodeRecordData40(recordData.subarray(0, packetSize), ip)
            : decodeRecordData16(recordData.subarray(0, packetSize), ip);
        records.push(record);
        recordData = recordData.subarray(packetSize);
    }
    return records;
}
//# sourceMappingURL=protocol.js.map