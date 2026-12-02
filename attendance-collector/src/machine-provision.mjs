// Legacy provisioning is disabled; preserve existing credentials without using them.
export async function provisionReaders(){throw Error('SSH provisioning is prohibited by the owner.')}
const text=e=>e?String(e).slice(0,300):null
export function machineState({version,hostname,interfaces,office,attendance,network,archive,configuration}) {
  const time=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null
  return {version,hostname,addresses:Object.values(interfaces).flat().filter(a=>a?.family==='IPv4'&&!a.internal).map(a=>a.address).slice(0,20),observedAt:new Date().toISOString(),
    employees:{total:office?.employees.total??null,receivedAt:time(office?.employees.receivedAt),error:text(office?.employees.error)},
    history:{cursor:office?.history.cursor??'0',error:text(office?.history.error)},archive,
    scanner:{lastReadAt:time(office?.scanner.lastReadAt),latestScanAt:time(office?.scanner.latestScanAt),error:text(office?.scanner.error)},
    attendance:{pending:attendance.pending??0,lastSentAt:time(attendance.lastSentAt),error:text(attendance.readerError||attendance.uploadError)},
    network:{pending:network.pending??0,lastReadAt:time(network.lastReadAt),lastSentAt:time(network.lastSentAt),error:text(network.error||network.uploadError)},
    configuration:{revision:configuration.revision??null,error:text(configuration.error)}}
}
