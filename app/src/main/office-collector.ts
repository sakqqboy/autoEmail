/** Viewers open even when the office Data Service is unavailable.
 * Collection is explicitly launched on the office computer, never by a viewer.
 */
export async function requireOfficeCollector(): Promise<boolean> {
  return true
}
