import { hydrateRoot, type Root } from 'react-dom/client'
import '../styles/palette-picker.css'
import { Cases, said, type PageName } from './Cases'

const element = document.getElementById('root')!
const served = element.cloneNode(true)
let root: Root | undefined

/** Begins again as after loading the page, only faster: with the HTML of the server, and with nothing that a test before has left. */
function start() {
  root?.unmount()
  element.replaceChildren(...served.cloneNode(true).childNodes)
  history.replaceState(null, '', location.pathname)
  scrollTo(0, 0)
  said.length = 0
  root = hydrateRoot(element, <Cases page={element.dataset.page as PageName} />)
}
start()
Object.assign(window, { said, start })
