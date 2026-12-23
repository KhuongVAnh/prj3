/**
 * Kiểm tra logic bảng trắng không cần mở phòng thật:
 * hình vuông giữ cạnh pixel, server lưu đúng loại công cụ, undo/redo và chặn ảnh xấu.
 */
import assert from 'node:assert/strict';
import { RoomService } from './src/signaling/room.service';
import {
  isAcceptedImageData,
  sanitizeCommittedStroke,
  sanitizeLiveDraw,
  sanitizeObjectPatch
} from './src/signaling/whiteboardPayload';
import { constrainShapeEnd } from '../client/src/components/whiteboardGeometry';

let passed = 0;

function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test('square and circle keep equal pixel sides', () => {
  for (const tool of ['square', 'circle'] as const) {
    const end = constrainShapeEnd(tool, { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.2 });
    const dx = Math.abs(end.x - 0.1) * 1920;
    const dy = Math.abs(end.y - 0.1) * 1080;
    assert.ok(Math.abs(dx - dy) < 0.2, `${tool} dx=${dx} dy=${dy}`);
  }
  const line = constrainShapeEnd('line', { x: 0.1, y: 0.1 }, { x: 0.4, y: 0.2 });
  assert.equal(line.x, 0.4);
  assert.equal(line.y, 0.2);
});

test('shape commit keeps its tool and pen strokes drop image payload', () => {
  const shape = sanitizeCommittedStroke(
    {
      id: 'shape-1',
      tool: 'rect',
      color: '#2563eb',
      size: 0.0042,
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.4, y: 0.5 }
      ],
      imageData: 'data:image/png;base64,aaaa'
    },
    'host',
    'Teacher'
  );
  assert.equal(shape.ok, true);
  if (shape.ok) {
    assert.equal(shape.stroke.tool, 'rect');
    assert.equal(shape.stroke.imageData, undefined);
  }

  const pen = sanitizeCommittedStroke(
    {
      id: 'pen-1',
      tool: 'eraser',
      color: 'nope',
      size: 0.004,
      points: [{ x: 0.2, y: 0.2 }]
    },
    'host',
    'Teacher'
  );
  assert.equal(pen.ok, true);
  if (pen.ok) assert.equal(pen.stroke.tool, 'eraser');
});

test('rejects svg, huge images and unknown tools', () => {
  assert.equal(isAcceptedImageData('data:image/svg+xml;base64,aaaa'), false);
  const bad = sanitizeCommittedStroke(
    {
      id: 'img-1',
      tool: 'image',
      color: '#111318',
      size: 0.004,
      points: [{ x: 0.2, y: 0.2 }],
      width: 0.3,
      height: 0.2,
      imageData: 'data:image/svg+xml;base64,' + 'A'.repeat(40)
    },
    'host',
    'Teacher'
  );
  assert.equal(bad.ok, false);

  const unknown = sanitizeCommittedStroke(
    { id: 'x', tool: 'spray', points: [{ x: 0.1, y: 0.1 }] },
    'host',
    'Teacher'
  );
  assert.equal(unknown.ok, false);
});

test('live shape replaces points and cancel is explicit', () => {
  const live = sanitizeLiveDraw({
    strokeId: 'live-1',
    tool: 'arrow',
    color: '#dc2626',
    size: 0.004,
    points: [
      { x: 0, y: 0 },
      { x: 2, y: -1 },
      { x: 0.5, y: 0.5 }
    ]
  });
  assert.ok(live);
  assert.equal(live?.replace, true);
  assert.equal(live?.points.length, 2);
  assert.equal(live?.points[1].x, 0.5);
  assert.equal(live?.points[0].y, 0);

  const cancel = sanitizeLiveDraw({ strokeId: 'live-1', cancel: true });
  assert.equal(cancel?.cancel, true);
  assert.equal(cancel?.points.length, 0);
});

test('object patch cannot smuggle a new image', () => {
  const patch = sanitizeObjectPatch({
    text: 'Xin chào',
    align: 'center',
    fill: '#dbeafe',
    imageData: 'data:image/png;base64,aaaa',
    width: 0.4
  });
  assert.deepEqual(patch, {
    text: 'Xin chào',
    align: 'center',
    fill: '#dbeafe',
    width: 0.4
  });
});

test('room stores shapes, text and images, then undo and redo', () => {
  const rooms = new RoomService();
  assert.equal(rooms.joinRoom('wb-check', 'host', 'Teacher').success, true);
  assert.equal(rooms.joinRoom('wb-check', 'guest', 'Student').success, true);
  assert.equal(rooms.toggleWhiteboard('wb-check', 'host', 'Teacher', true).ok, true);

  const text = sanitizeCommittedStroke(
    {
      id: 'text-1',
      tool: 'text',
      color: '#111318',
      size: 0.004,
      points: [{ x: 0.2, y: 0.3 }],
      text: 'Nháp',
      fontSize: 32 / 1080,
      align: 'left',
      width: 0.3
    },
    'host',
    'Teacher'
  );
  assert.equal(text.ok, true);
  if (!text.ok) return;
  assert.equal(rooms.addWhiteboardStroke('wb-check', text.stroke).ok, true);

  const imageData = `data:image/png;base64,${Buffer.from('hello-image').toString('base64')}`;
  const image = sanitizeCommittedStroke(
    {
      id: 'img-1',
      tool: 'image',
      color: '#111318',
      size: 0.004,
      points: [{ x: 0.3, y: 0.3 }],
      width: 0.3,
      height: 0.2,
      imageData
    },
    'guest',
    'Student'
  );
  assert.equal(image.ok, true);
  if (!image.ok) return;
  assert.equal(rooms.addWhiteboardStroke('wb-check', image.stroke).ok, true);

  assert.equal(rooms.updateWhiteboardObject('wb-check', 'text-1', { text: 'Đã sửa', align: 'center' }), true);
  const stored = rooms.getRoom('wb-check')!.whiteboard.strokes.find(item => item.id === 'text-1');
  assert.equal(stored?.text, 'Đã sửa');
  assert.equal(stored?.align, 'center');

  assert.equal(rooms.removeWhiteboardObject('wb-check', 'guest', 'img-1'), true);
  assert.equal(rooms.getRoom('wb-check')!.whiteboard.strokes.some(item => item.id === 'img-1'), false);
  const restoredImage = rooms.redoWhiteboardStroke('wb-check', 'guest');
  assert.equal(restoredImage?.stroke.id, 'img-1');
  assert.equal(restoredImage?.stroke.imageData, imageData);

  assert.equal(rooms.undoWhiteboardStroke('wb-check', 'host'), 'text-1');
  assert.equal(rooms.getRoom('wb-check')!.whiteboard.strokes.some(item => item.id === 'text-1'), false);
  const restoredText = rooms.redoWhiteboardStroke('wb-check', 'host');
  assert.equal(restoredText?.stroke.text, 'Đã sửa');
  assert.equal(rooms.getRoom('wb-check')!.whiteboard.strokes.length, 2);

  rooms.clearWhiteboard('wb-check');
  assert.equal(rooms.getRoom('wb-check')!.whiteboard.strokes.length, 0);
  assert.equal(rooms.redoWhiteboardStroke('wb-check', 'host'), null);
});

console.log(`\n${passed} whiteboard checks passed`);
