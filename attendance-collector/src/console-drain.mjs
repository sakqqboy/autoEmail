/** A timeout refuses replacement; recovery waits for the old drain to finish. */
export async function drainForRestart({expiresAt,drain,resume,finish,closing,settled,now=Date.now,limit=35000}){
 let timer,timedOut=false;
 const work=Promise.resolve().then(drain);
 const recover=async()=>{try{if(!closing())await resume();}finally{settled();}};
 try{
  const left=Date.parse(expiresAt)-now()-2000;
  if(left<=0)throw Error('Restart expired.');
  await Promise.race([work,new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;reject(Error('Safe shutdown exceeded the command deadline. Data Service was not restarted.'));},Math.min(left,limit));})]);
  if(closing()||now()>=Date.parse(expiresAt)-1000)throw Error('Restart expired or shutdown is already in progress.');
  await finish();
 }catch(error){
  if(timedOut)void work.then(recover).catch(()=>settled());
  else{await work.catch(()=>{});await recover();}
  throw error;
 }finally{clearTimeout(timer);}
}
