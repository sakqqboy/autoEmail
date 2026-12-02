/**
 * Bundled typefaces.
 *
 * The fonts ship inside the application rather than being fetched at runtime:
 * this is an internal tool that has to look right on a machine with no
 * internet access, and the Thai family in particular is not something Windows
 * can be relied on to substitute well.
 *
 * Only the subsets and weights the interface actually uses are imported —
 * latin for the UI and data, thai for the subject line, the message body and
 * employee nicknames. Everything else in the packages stays out of the bundle.
 */

import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'

import '@fontsource/ibm-plex-sans-thai/thai-400.css'
import '@fontsource/ibm-plex-sans-thai/thai-500.css'
import '@fontsource/ibm-plex-sans-thai/thai-600.css'

import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
