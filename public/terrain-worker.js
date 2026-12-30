// Draws the land beside the page, so that the page itself stays free.
import { createShop } from './terrain-make.js';

const order = createShop((key, image) => { postMessage({ key, image }, image instanceof ImageBitmap ? [image] : []); });
addEventListener('message', ({ data }) => { order(data); });
