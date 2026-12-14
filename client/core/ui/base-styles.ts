import accents from '../../../src/core/config/appearance.css'
import brandMark from './brand-mark.css'
import base from './base-styles.css'
import theme from './console-theme.css'
import controls from './console-controls.css'
import modal from './modal.css'
import pathPicker from '../../tabs/system/schema-path.css'
import redesign from './redesign.css'
import personas from '../../tabs/system/personas.css'
import tide from './tide.css'
import touch from './touch.css'
import { appearanceCss } from '../../../src/core/config/appearance-css.ts'

export const CSS = [
  base,
  theme,
  appearanceCss,
  accents,
  controls,
  modal,
  redesign,
  brandMark,
  pathPicker,
  personas,
  tide,
  touch,
].join('\n')
