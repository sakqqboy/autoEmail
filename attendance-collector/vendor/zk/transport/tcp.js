import net from "node:net";
import { makeCommKey, getReplyCommandId } from "../auth.js";
import { COMMANDS, MAX_CHUNK, RECORD_PACKET_SIZE_TCP, REQUEST_DATA, USER_PACKET_SIZE_TCP, } from "../constants.js";
import { checkNotEventTCP, createTCPHeader, decodeDeviceTime, decodeTCPHeader, encodeDeviceTime, exportErrorMessage, assertAckReply, decodeRecordRealTimeLog52, parseAttendancesFromBuffer, parseUsersFromBuffer, removeTcpHeader, } from "../protocol.js";
export class TcpTransport {
    ip;
    userPacketSize = USER_PACKET_SIZE_TCP;
    port;
    timeout;
    commKey;
    sessionId = 0;
    replyId = 0;
    socket = null;
    constructor(ip, port, timeout, commKey = 0) {
        this.ip = ip;
        this.port = port;
        this.timeout = timeout;
        this.commKey = commKey;
    }
    createSocket(onError, onClose) {
        return new Promise((resolve, reject) => {
            const socket = new net.Socket();
            this.socket = socket;
            socket.once("error", (err) => {
                onError?.(err);
                reject(err);
            });
            // setTimeout only emits an event; explicitly terminate an unreachable socket.
            socket.once("timeout", () => {
              const error = Object.assign(new Error("TCP connection timed out"), { code: "ETIMEDOUT" });
              socket.destroy(error);
            });
            
            socket.once("connect", () => resolve(socket));
            socket.once("close", () => {
                this.socket = null;
                onClose?.();
            });
            if (this.timeout)
                socket.setTimeout(this.timeout);
            socket.connect(this.port, this.ip);
        });
    }
    closeSocket() {
        return new Promise((resolve) => {
            if (!this.socket) {
                resolve();
                return;
            }
            this.socket.removeAllListeners("data");
            this.socket.end(() => resolve());
            setTimeout(() => resolve(), 2000);
        });
    }
    writeMessage(msg, isConnect = false) {
        return new Promise((resolve, reject) => {
            if (!this.socket)
                return reject(new Error("Socket is not connected"));
            let timer = null;
            this.socket.once("data", (data) => {
                if (timer)
                    clearTimeout(timer);
                resolve(data);
            });
            this.socket.write(msg, (err) => {
                if (err)
                    return reject(err);
                if (this.timeout) {
                    timer = setTimeout(() => reject(new Error("TIMEOUT_ON_WRITING_MESSAGE")), isConnect ? 2000 : this.timeout);
                }
            });
        });
    }
    requestData(msg) {
        return new Promise((resolve, reject) => {
            if (!this.socket)
                return reject(new Error("Socket is not connected"));
            let timer = null;
            let replyBuffer = Buffer.alloc(0);
            const finish = (data) => {
                this.socket?.removeListener("data", onData);
                if (timer)
                    clearTimeout(timer);
                resolve(data);
            };
            const onData = (data) => {
                replyBuffer = Buffer.concat([replyBuffer, data]);
                if (checkNotEventTCP(data))
                    return;
                if (timer)
                    clearTimeout(timer);
                const header = decodeTCPHeader(replyBuffer.subarray(0, 16));
                if (header.commandId === COMMANDS.CMD_DATA) {
                    timer = setTimeout(() => finish(replyBuffer), 1000);
                }
                else {
                    timer = setTimeout(() => reject(new Error("TIMEOUT_ON_RECEIVING_REQUEST_DATA")), this.timeout);
                    const packetLength = data.readUIntLE(4, 2);
                    if (packetLength > 8)
                        finish(data);
                }
            };
            this.socket.on("data", onData);
            this.socket.write(msg, (err) => {
                if (err)
                    reject(err);
                timer = setTimeout(() => reject(new Error("TIMEOUT_IN_RECEIVING_RESPONSE_AFTER_REQUESTING_DATA")), this.timeout);
            });
        });
    }
    async executeCmd(command, data = "") {
        if (command === COMMANDS.CMD_CONNECT) {
            this.sessionId = 0;
            this.replyId = 0;
        }
        else {
            this.replyId++;
        }
        const buf = createTCPHeader(command, this.sessionId, this.replyId, data);
        const reply = await this.writeMessage(buf, command === COMMANDS.CMD_CONNECT || command === COMMANDS.CMD_EXIT);
        const payload = removeTcpHeader(reply);
        const skipValidation = command === COMMANDS.CMD_CONNECT || command === COMMANDS.CMD_AUTH;
        if (!skipValidation) {
            assertAckReply(payload, exportErrorMessage(command));
        }
        if (command === COMMANDS.CMD_CONNECT && payload.length >= 6) {
            this.sessionId = payload.readUInt16LE(4);
        }
        return payload;
    }
    sendChunkRequest(start, size) {
        this.replyId++;
        const reqData = Buffer.alloc(8);
        reqData.writeUInt32LE(start, 0);
        reqData.writeUInt32LE(size, 4);
        const buf = createTCPHeader(COMMANDS.CMD_DATA_RDY, this.sessionId, this.replyId, reqData);
        this.socket?.write(buf);
    }
    readWithBuffer(reqData, onProgress) {
        return new Promise((resolve, reject) => {
            if (!this.socket)
                return reject(new Error("Socket is not connected"));
            this.replyId++;
            const buf = createTCPHeader(COMMANDS.CMD_DATA_WRRQ, this.sessionId, this.replyId, reqData);
            this.requestData(buf)
                .then((reply) => {
                const header = decodeTCPHeader(reply.subarray(0, 16));
                if (header.commandId === COMMANDS.CMD_DATA) {
                    resolve({ data: reply.subarray(16) });
                    return;
                }
                if (header.commandId !== COMMANDS.CMD_ACK_OK &&
                    header.commandId !== COMMANDS.CMD_PREPARE_DATA) {
                    reject(new Error(`ERROR_IN_UNHANDLE_CMD ${exportErrorMessage(header.commandId)}`));
                    return;
                }
                const recvData = reply.subarray(16);
                const size = recvData.readUIntLE(1, 4);
                const remain = size % MAX_CHUNK;
                const numberChunks = Math.round(size - remain) / MAX_CHUNK;
                let totalPackets = numberChunks + (remain > 0 ? 1 : 0);
                let replyData = Buffer.alloc(0);
                let totalBuffer = Buffer.alloc(0);
                let realTotalBuffer = Buffer.alloc(0);
                const timeout = 10000;
                let timer = setTimeout(() => {
                    finish(replyData, new Error("TIMEOUT WHEN RECEIVING PACKET"));
                }, timeout);
                const finish = (data, err = null) => {
                    if (timer)
                        clearTimeout(timer);
                    resolve({ data, err });
                };
                const onData = (packet) => {
                    if (checkNotEventTCP(packet))
                        return;
                    if (timer)
                        clearTimeout(timer);
                    timer = setTimeout(() => finish(replyData, new Error(`TIME OUT !! ${totalPackets} PACKETS REMAIN !`)), timeout);
                    totalBuffer = Buffer.concat([totalBuffer, packet]);
                    // A single Node `data` event can contain several complete ZK TCP
                    // frames. Drain all of them now; waiting for a later event leaves
                    // the final coalesced frames stranded in `totalBuffer` forever.
                    while (totalBuffer.length >= 8) {
                        const packetLength = totalBuffer.readUIntLE(4, 2);
                        if (totalBuffer.length < 8 + packetLength)
                            break;
                        realTotalBuffer = Buffer.concat([
                            realTotalBuffer,
                            totalBuffer.subarray(16, 8 + packetLength),
                        ]);
                        totalBuffer = totalBuffer.subarray(8 + packetLength);
                        if ((totalPackets > 1 &&
                            realTotalBuffer.length === MAX_CHUNK + 8) ||
                            (totalPackets === 1 && realTotalBuffer.length === (remain || MAX_CHUNK) + 8)) {
                            replyData = Buffer.concat([
                                replyData,
                                realTotalBuffer.subarray(8),
                            ]);
                            totalBuffer = Buffer.alloc(0);
                            realTotalBuffer = Buffer.alloc(0);
                            totalPackets -= 1;
                            onProgress?.(replyData.length, size);
                            if (totalPackets <= 0) {
                                finish(replyData);
                                return;
                            }
                            // Ask for the next block only after this one is complete. The
                            // terminal drops requests when all 20+ blocks are written at
                            // once, which makes large attendance histories intermittent.
                            this.sendChunkRequest(replyData.length, Math.min(MAX_CHUNK, size - replyData.length));
                        }
                    }
                };
                this.socket.once("close", () => {
                    finish(replyData, new Error("Socket is disconnected unexpectedly"));
                });
                this.socket.on("data", onData);
                this.sendChunkRequest(0, Math.min(MAX_CHUNK, size));
            })
                .catch(reject);
        });
    }
    async withFreeData(fn) {
        if (this.socket)
            await this.freeData();
        const result = await fn();
        if (this.socket)
            await this.freeData();
        return result;
    }
    async connect(onError, onClose) {
        await this.createSocket(onError, onClose);
        const reply = await this.executeCmd(COMMANDS.CMD_CONNECT, "");
        if (!reply || reply.length < 6) {
            throw new Error("NO_REPLY_ON_CMD_CONNECT");
        }
        const commandId = getReplyCommandId(reply);
        this.sessionId = reply.readUInt16LE(4);
        if (commandId === COMMANDS.CMD_ACK_UNAUTH) {
            const authReply = await this.executeCmd(COMMANDS.CMD_AUTH, makeCommKey(this.commKey, this.sessionId));
            if (getReplyCommandId(authReply) === COMMANDS.CMD_ACK_UNAUTH) {
                throw new Error("Invalid communication key (commKey). Set the correct commKey in ZKTecoClient options.");
            }
            assertAckReply(authReply, "CMD_AUTH");
        }
        else if (commandId !== COMMANDS.CMD_ACK_OK) {
            throw new Error(`Invalid connect response: ${exportErrorMessage(commandId)} (wrong port or not a ZKTeco device?)`);
        }
    }
    async disconnect() {
        try {
            await this.executeCmd(COMMANDS.CMD_EXIT, "");
        }
        catch {
            // ignore
        }
        await this.closeSocket();
    }
    async freeData() {
        return this.executeCmd(COMMANDS.CMD_FREE_DATA, "");
    }
    async disableDevice() {
        return this.executeCmd(COMMANDS.CMD_DISABLEDEVICE, REQUEST_DATA.DISABLE_DEVICE);
    }
    async enableDevice() {
        return this.executeCmd(COMMANDS.CMD_ENABLEDEVICE, "");
    }
    async refreshData() {
        return this.executeCmd(COMMANDS.CMD_REFRESHDATA, "");
    }
    async getInfo() {
        const data = await this.executeCmd(COMMANDS.CMD_GET_FREE_SIZES, "");
        if (data.length < 76) {
            throw new Error("Invalid getInfo response: payload too short (wrong port or not a ZKTeco device?)");
        }
        return {
            userCounts: data.readUIntLE(24, 4),
            logCounts: data.readUIntLE(40, 4),
            logCapacity: data.readUIntLE(72, 4),
        };
    }
    async getUsers() {
        return this.withFreeData(() => this.readWithBuffer(REQUEST_DATA.GET_USERS));
    }
    async getFingerprintTemplates() {
        return this.withFreeData(() => this.readWithBuffer(REQUEST_DATA.GET_FINGERPRINT_TEMPLATES));
    }
    async getAttendances(onProgress) {
        return this.withFreeData(() => this.readWithBuffer(REQUEST_DATA.GET_ATTENDANCE_LOGS, onProgress));
    }
    async clearAttendanceLog() {
        return this.executeCmd(COMMANDS.CMD_CLEAR_ATTLOG, "");
    }
    async clearDeviceData() {
        return this.executeCmd(COMMANDS.CMD_CLEAR_DATA, "");
    }
    async sendWithBuffer(buffer) {
        await this.freeData();
        const size = buffer.length;
        const prep = Buffer.alloc(4);
        prep.writeUInt32LE(size, 0);
        await this.executeCmd(COMMANDS.CMD_PREPARE_DATA, prep);
        let offset = 0;
        while (offset < size) {
            const chunk = buffer.subarray(offset, offset + MAX_CHUNK);
            await this.executeCmd(COMMANDS.CMD_DATA, chunk);
            offset += chunk.length;
        }
    }
    async setUser(payload) {
        return this.executeCmd(COMMANDS.CMD_USER_WRQ, payload);
    }
    async deleteUser(uid) {
        const buf = Buffer.alloc(2);
        buf.writeUInt16LE(uid, 0);
        return this.executeCmd(COMMANDS.CMD_DELETE_USER, buf);
    }
    async openDoor(delaySec) {
        return this.executeCmd(COMMANDS.CMD_UNLOCK, String(delaySec));
    }
    async getTime() {
        const data = await this.executeCmd(COMMANDS.CMD_GET_TIME, "");
        return decodeDeviceTime(data.readUIntLE(0, 4));
    }
    async setTime(date) {
        const buf = Buffer.alloc(4);
        buf.writeUInt32LE(encodeDeviceTime(date), 0);
        return this.executeCmd(COMMANDS.CMD_SET_TIME, buf);
    }
    getRealTimeLogs(callback) {
        if (!this.socket)
            return;
        this.replyId++;
        const buf = createTCPHeader(COMMANDS.CMD_REG_EVENT, this.sessionId, this.replyId, Buffer.from([0x01, 0x00, 0x00, 0x00]));
        this.socket.write(buf);
        if (this.socket.listenerCount("data") === 0) {
            this.socket.on("data", (data) => {
                if (!checkNotEventTCP(data) || data.length <= 16)
                    return;
                callback(decodeRecordRealTimeLog52(data));
            });
        }
    }
    parseUsers(data) {
        return parseUsersFromBuffer(data, USER_PACKET_SIZE_TCP, this.ip);
    }
    parseAttendances(data) {
        return parseAttendancesFromBuffer(data, RECORD_PACKET_SIZE_TCP, this.ip);
    }
}
//# sourceMappingURL=tcp.js.map
