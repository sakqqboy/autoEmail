import {app} from 'electron'
import {assetApiUrl} from '../api/tcf-asset'
import {readSession,requireAccessToken} from './session'
import {createAppPresence} from './live-presence'

const presence=createAppPresence(()=>{
 const session=readSession()
 return session?{owner:session.user.id,baseUrl:assetApiUrl(),token:requireAccessToken(),version:app.getVersion()}:null
})
export const startAppPresence=presence.start
export const stopAppPresence=presence.stop
