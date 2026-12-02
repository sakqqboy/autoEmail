import printer from './printer-apeos.png'
import scanner from './finger-scanner.jpg'
import tcfScanner from './finger-scanner-tcf.png'
import iapfScanner from './finger-scanner-iapf.png'
import router from './router-cisco.png'
import accessPoint from './access-point-ap505.png'
import server from './server-t130.png'
import networkSwitch from './switch-cisco.png'
import other from './other.jpg'
import type { NetworkDeviceInput } from '@shared/networkMonitor'

/** User-selected photo cutouts and credited reference photos, bundled locally. */
export const NETWORK_DEVICE_PHOTOS: Record<NetworkDeviceInput['kind'], {
  src: string; author: string; source?: string; license?: string; licenseUrl?: string
}> = {
  PRINTER: { src: printer, author: 'User-provided photograph · background removed' },
  FINGER_SCANNER: { src: scanner, author: '中少', source: 'https://commons.wikimedia.org/wiki/File:A_ZKT-ECO_fingerprint_scanner_in_Guangzhou_Haizhu_20220405-01.jpg', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  ROUTER: { src: router, author: 'User-provided photograph · background removed' },
  ACCESS_POINT: { src: accessPoint, author: 'User-provided photograph · background removed' },
  SERVER: { src: server, author: 'User-provided photograph · background removed' },
  OTHER: { src: other, author: 'KoS', source: 'https://commons.wikimedia.org/wiki/File:Switch_reseau.jpg', license: 'Public domain', licenseUrl: 'https://commons.wikimedia.org/wiki/File:Switch_reseau.jpg' },
  SWITCH: { src: networkSwitch, author: 'User-provided photograph · background removed' }
}

/** The two supplied scanner photographs belong to these exact registered endpoints. */
export const SCANNER_DEVICE_PHOTOS: Record<string, {src:string;author:string}> = {
  '192.168.1.163': {src:tcfScanner,author:'User-provided TCF photograph · background removed'},
  '192.168.10.10': {src:iapfScanner,author:'User-provided IAPF photograph · background removed'}
}
export function networkDevicePhoto(device:Pick<NetworkDeviceInput,'kind'|'ip'>):{src:string;author:string} {
  return device.kind==='FINGER_SCANNER'&&SCANNER_DEVICE_PHOTOS[device.ip]||NETWORK_DEVICE_PHOTOS[device.kind]
}
