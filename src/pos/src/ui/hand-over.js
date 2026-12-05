/**
 * "Can I get a receipt?" - the one action, shared by the sale-complete screen
 * and the receipt history, so both behave identically.
 */

import { toast } from './toast.js';
import { store } from '../lib/store.js';
import { shareReceipt } from './receipt-image.js';

/**
 * handOverReceipt(receipt, button?)
 *
 * Disables the button while the image renders (a receipt takes a moment on a
 * slow tablet) and reports what actually happened.
 */
export async function handOverReceipt(receipt, button = null) {
  if (button) button.disabled = true;
  try {
    const how = await shareReceipt(receipt, store);
    if (how === 'downloaded') toast('小票已保存为图片', { icon: 'fileDown' });
    else if (how === 'shared') toast('小票已分享', { icon: 'share' });
  } catch (err) {
    console.error(err);
    toast('无法生成小票图片', { icon: 'alert' });
  } finally {
    if (button) button.disabled = false;
  }
}
