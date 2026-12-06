import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { roundedWindowShape, attachWindowAppearance } from '../window-appearance.mjs';

test('rounded region keeps the centre and edges while excluding corner pixels', () => {
  const shape = roundedWindowShape(800, 600);
  const contains = (x,y) => shape.some(r => x >= r.x && x < r.x+r.width && y >= r.y && y < r.y+r.height);
  for (const [x,y] of [[0,0],[799,0],[0,599],[799,599]]) assert.equal(contains(x,y),false);
  for (const [x,y] of [[400,0],[0,300],[799,300],[400,599],[400,300]]) assert.equal(contains(x,y),true);
  for (const r of roundedWindowShape(12,10)) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x+r.width <= 12 && r.y+r.height <= 10);
  }
});

test('maximize removes clipping; restoring reapplies it at the current size', async () => {
  const win = new EventEmitter();
  let maximized=false, destroyed=false, width=800;
  const shapes=[];
  Object.assign(win, {isDestroyed:()=>destroyed,isMaximized:()=>maximized,isFullScreen:()=>false,getSize:()=>[width,600],setShape:s=>shapes.push(s)});
  attachWindowAppearance(win,'win32');
  await delay(30);
  assert.ok(shapes.at(-1).length > 0);
  const initialCount=shapes.length;
  win.emit('resize');await delay(30);
  assert.equal(shapes.length,initialCount,'same-size events must not reapply the region');
  maximized=true;win.emit('maximize');await delay(30);
  assert.deepEqual(shapes.at(-1),[]);
  maximized=false;width=1000;win.emit('unmaximize');await delay(30);
  assert.ok(shapes.at(-1).some(r=>r.width===1000));
  const count=shapes.length;
  win.emit('resize');destroyed=true;win.emit('closed');await delay(30);
  assert.equal(shapes.length,count);
});
