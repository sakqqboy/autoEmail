# Network Monitor reference photographs

The five device photos below were selected and supplied by the user on 4 November 2026. Built-in imagegen produced transparent background cutouts for Local 0.6.46; preserve the original supplied files. These are illustrative photos, not evidence of the registered asset's model. Do not assign the replaced Wikimedia images' licenses to them. The application bundles the assets and makes no external image request.

| Active asset | User-supplied source under `C:/Users/sakna/Desktop/email sender/devices/` | Device kind |
| --- | --- | --- |
| access-point-ap505.png | ap-505-1.jpg | Access point |
| printer-apeos.png | 4570k.png | Printer |
| switch-cisco.png | images.jpg | Switch |
| router-cisco.png | router.jpg | Router |
| server-t130.png | 20180830102829_31260_23_1.jpg | Server |

Edit brief: remove only the studio background, matte and floor reflection; preserve the complete device, original view/proportions/colours/physical details; centre on transparent alpha with about 4% padding. CSS uses `object-fit: contain`, without multiply blending, over a frame tinted from the device border. Generator results and hashes are recorded in `output/network-monitor-0.6.46/` at the repository root.

`finger-scanner.jpg` remains a fallback for unrecognized scanner addresses; `other.jpg` remains active for Other devices. Both use the credited reference photographs below. The remaining old assets are retained as historical sources; they are no longer imported for the five replaced kinds. Each reference photo retains its listed license independently of application code.

| Local file | Photographer | Source | License |
| --- | --- | --- | --- |
| printer.png | diskdepot.co.uk | [HP LaserJet 4100TN](https://commons.wikimedia.org/wiki/File:Hp-laserjet-printer.png) | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| finger-scanner.jpg | 中少 | [ZKT-ECO fingerprint scanner](https://commons.wikimedia.org/wiki/File:A_ZKT-ECO_fingerprint_scanner_in_Guangzhou_Haizhu_20220405-01.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| router.jpg | Evan-Amos | [Linksys wireless router](https://commons.wikimedia.org/wiki/File:Linksys-Wireless-G-Router.jpg) | Public domain |
| access-point.jpg | TaurusEmerald | [Ubiquiti UniFi E7](https://commons.wikimedia.org/wiki/File:Ubiquiti_UniFi_E7.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| server.jpg | Jon 'ShakataGaNai' Davis | [Dell PowerEdge 1950 servers](https://commons.wikimedia.org/wiki/File:Five_Dell_PowerEdge_1950s_Front.jpg) | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| other.jpg | KoS | [Netgear network switch](https://commons.wikimedia.org/wiki/File:Switch_reseau.jpg) | Public domain |

## Scanner photographs — Local 0.6.50, 6 November 2026

The user explicitly mapped the first supplied photo to TCF `192.168.1.163` and the second to IAPF `192.168.10.10`. These overrides apply only to Finger scanner rows. Other addresses retain the generic reference photograph.

| Asset | Supplied file | Endpoint |
| --- | --- | --- |
| finger-scanner-tcf.png | A0181365OK_BIG_2.avif | 192.168.1.163 |
| finger-scanner-iapf.png | finger2.jpg | 192.168.10.10 |

Both images were edited using built-in imagegen in background-extraction mode, preserving the supplied product view and producing transparent alpha. The AVIF was losslessly decoded to PNG solely for preview/tool compatibility. Original supplied files remain unchanged. The full prompts, source/output paths and SHA-256 hashes are in `output/scanner-cards-0.6.50/image-edits.json`. Use the shared `object-fit: contain` style, frame, padding and shadows; do not restore the old cropped scanner image style. Compact scanner cards display their saved IP and location using the same markup as AP/printer cards.
