import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { ItComputerRequests } from './asset/ItComputerRequests'
import './asset/AssetApp.css'

export function NewEmployeeComputersScreen(): React.JSX.Element {
  const closeModule = useNavigation((state) => state.closeModule)
  const backLabel = useModuleBackLabel()
  return <PageFrame back={{ label: backLabel, onClick: closeModule }}
    title="New Employee Computers"
    lede="A smooth start for every new joiner. Manage computer stock and prepare each employee’s handover.">
    <ItComputerRequests />
  </PageFrame>
}
