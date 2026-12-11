import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
// the new look (2026-12-11): Inter for text, Barlow for headings – bundled, OFL
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow/700.css'
import './styles.css'
import './design.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
