// Built on its own into shot.js and served by tackserver at /api/shot.js. The overlay loads it
// only when someone has screenshots turned on, so pages never pay for it
// otherwise.
import html2canvas from 'html2canvas-pro'
;(window as unknown as { tackHtml2canvas: typeof html2canvas }).tackHtml2canvas = html2canvas
