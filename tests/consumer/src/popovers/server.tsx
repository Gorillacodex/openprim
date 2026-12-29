import { renderToString } from 'react-dom/server'
import { Cases, type PageName } from './Cases'

export const html = (page: PageName) => renderToString(<Cases page={page} />)
