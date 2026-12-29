import { renderToString } from 'react-dom/server'
import { Cases } from './Cases'

export const html = (open: boolean) => renderToString(<Cases open={open} />)
