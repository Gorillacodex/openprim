import { hydrateRoot } from 'react-dom/client'
import '../styles/palette-picker.css'
import { Cases, said } from './Cases'

const root = document.getElementById('root')!
hydrateRoot(root, <Cases open={root.dataset.open === 'true'} />)
Object.assign(window, { said })
