import { findDepartment, findModule, type ModuleId } from '@shared/departments'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'

/**
 * Any program that is listed, agreed on, and not built.
 *
 * It says so rather than showing an empty form, for the same reason the unbuilt
 * steps did: a screen that looks finished and does nothing is worse than one
 * that admits what it is. What goes in it is the next conversation, not a guess
 * made now.
 *
 * There was one of these per program — `HrAnnouncementScreen`, with HR written
 * into every line of it. Once the customer's catalogue gave every department an
 * announcement and IT two more programs of its own, that was seven copies of
 * the same page waiting to be written. It reads the name, the summary and the
 * department out of `MODULES` instead, so a program marked `planned` arrives
 * here with nothing to add; `App.tsx` routes by status, not by id.
 *
 * `NotYetBuilt` from `primitives.tsx` says the same thing, but it is coloured
 * for the white content area a tool renders into. This page is on the shell's
 * navy field, where that component's text would be unreadable.
 */
export function PlannedProgramScreen({ module: id }: { module: ModuleId }): React.JSX.Element {
  const closeModule = useNavigation((s) => s.closeModule)

  const module = findModule(id)
  const department = module ? findDepartment(module.department) : undefined
  const backLabel = useModuleBackLabel()

  return (
    <PageFrame
      back={{ label: backLabel, onClick: closeModule }}
      title={module?.name ?? 'Planned program'}
      lede={module?.summary}
    >
      <div className="planned">
        <span className="planned__tag mono">Not built yet</span>
        <p className="planned__body">
          Nothing about this program has been decided beyond the line above — what it carries,
          who it reaches, and how it is answered are all still open.
        </p>
        <p className="planned__body">
          It is listed on the {department?.name ?? 'department'} page so the menu shows the whole
          picture rather than a partial one.
        </p>
      </div>
    </PageFrame>
  )
}
