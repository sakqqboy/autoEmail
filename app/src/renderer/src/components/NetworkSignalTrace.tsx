import { memo,useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef } from 'react'
import type { InternetSample } from '@shared/networkMonitor'
import { SIGNAL_BOTTOM,SIGNAL_DELAY_MS,SIGNAL_HEIGHT,SIGNAL_LEFT,SIGNAL_PIXELS_PER_MS,SIGNAL_RIGHT,SIGNAL_WINDOW_MS,signalHead,signalTrace } from '@shared/networkSignal'

const clock=(at:number):string=>new Date(at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'})
/** Animate only SVG transforms. Measurements never restart the animation or update React per frame. */
export const NetworkSignalTrace=memo(function NetworkSignalTrace({samples,active=true}:{samples:InternetSample[];active?:boolean}):React.JSX.Element {
  const clip=`network-signal-${useId().replace(/:/g,'_')}`
  const trace=useMemo(()=>signalTrace(samples),[samples]),current=useRef(trace)
  const horizontal=useRef<SVGGElement>(null),vertical=useRef<SVGGElement>(null),head=useRef<SVGCircleElement>(null)
  const midLabel=useRef<SVGTextElement>(null),topLabel=useRef<SVGTextElement>(null)
  const startLabel=useRef<SVGTextElement>(null),endLabel=useRef<SVGTextElement>(null)
  const scale=useRef(trace.max),lastFrame=useRef(0),lastSecond=useRef(-1),animated=useRef(true)
  const draw=useCallback((frame:number):void=>{
    const data=current.current
    // A monotonic clock keeps scrolling independent of React renders and sample arrivals.
    const at=performance.timeOrigin+frame-SIGNAL_DELAY_MS
    const dt=lastFrame.current?Math.max(0,frame-lastFrame.current):16
    lastFrame.current=frame
    scale.current=animated.current?scale.current+(data.max-scale.current)*(1-Math.exp(-dt/180)):data.max
    horizontal.current?.setAttribute('transform',`translate(${data.points.length?SIGNAL_RIGHT-(at-data.anchor)*SIGNAL_PIXELS_PER_MS:0},0)`)
    vertical.current?.setAttribute('transform',`translate(0,${SIGNAL_BOTTOM}) scale(1,${SIGNAL_HEIGHT/scale.current})`)
    const point=signalHead(data,at)
    if(head.current){
      head.current.style.display=point?'':'none'
      if(point){head.current.setAttribute('cx',String(point.x));head.current.setAttribute('cy',String(SIGNAL_BOTTOM-point.latency/scale.current*SIGNAL_HEIGHT))}
    }
    const top=String(Math.round(scale.current)),middle=String(Math.round(scale.current/2))
    if(topLabel.current&&topLabel.current.textContent!==top)topLabel.current.textContent=top
    if(midLabel.current&&midLabel.current.textContent!==middle)midLabel.current.textContent=middle
    const second=Math.floor(at/1000)
    if(second!==lastSecond.current){
      lastSecond.current=second
      if(startLabel.current)startLabel.current.textContent=clock(at-SIGNAL_WINDOW_MS)
      if(endLabel.current)endLabel.current.textContent=clock(at)
    }
  },[])
  useLayoutEffect(()=>{current.current=trace;draw(performance.now())},[trace,draw])
  useEffect(()=>{
    const media=window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame=0
    const tick=(now:number):void=>{draw(now);frame=window.requestAnimationFrame(tick)}
    const resume=():void=>{
      window.cancelAnimationFrame(frame);animated.current=!media.matches;lastFrame.current=0
      draw(performance.now())
      if(active&&!document.hidden&&!media.matches)frame=window.requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange',resume);media.addEventListener('change',resume);resume()
    return ()=>{window.cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',resume);media.removeEventListener('change',resume)}
  },[draw,active])
  return <svg className="network-signal" viewBox="0 0 960 185" role="img" aria-label="Continuously scrolling Internet response graph, five minute window">
    <defs><clipPath id={clip}><rect x={SIGNAL_LEFT} y="20" width={SIGNAL_RIGHT-SIGNAL_LEFT} height="135"/></clipPath></defs>
    {[0,.5,1].map(t=><g key={t}><line x1={SIGNAL_LEFT} y1={SIGNAL_BOTTOM-t*SIGNAL_HEIGHT} x2={SIGNAL_RIGHT} y2={SIGNAL_BOTTOM-t*SIGNAL_HEIGHT}/>
      <text ref={t===1?topLabel:t===.5?midLabel:undefined} x="42" y={154-t*SIGNAL_HEIGHT} textAnchor="end">{t===0?'0':null}</text></g>)}
    <g clipPath={`url(#${clip})`}><g ref={horizontal} className="network-signal__scroll">
      <g ref={vertical}><path d={trace.path} vectorEffect="non-scaling-stroke"/></g>
      {trace.points.filter(point=>point.latency===null).map(point=><circle className="is-failed" key={point.at} cx={point.x} cy={SIGNAL_BOTTOM} r="3"/>)}
      <circle ref={head} className="network-signal__head" r="3.5"/>
    </g></g>
    <text ref={startLabel} x={SIGNAL_LEFT} y="177"/><text ref={endLabel} x={SIGNAL_RIGHT} y="177" textAnchor="end"/>
  </svg>
})
