import lockup from '@renderer/assets/tcf-connect-brand.png'
import './ConnectBrand.css'

export function ConnectBrand(): React.JSX.Element {
  return <img className="connect-brand" src={lockup} alt=""
    width={1000} height={190} draggable={false} />
}
