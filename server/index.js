const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('http');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// State: hold pages
let pages = { 'page-1': { size: 'a4', strokes: [] } };
let currentPageId = 'page-1';

wss.on('connection', (ws) => {
  console.log('Client connected');

  // Send existing state to new client
  ws.send(JSON.stringify({ type: 'init', pages, currentPageId }));

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      
      if (data.type === 'draw') {
        if (!pages[currentPageId]) return;
        pages[currentPageId].strokes.push(data);
        wss.clients.forEach(client => {
          if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
        });
      } else if (data.type === 'start') {
        if (!pages[currentPageId]) return;
        const strokeData = {
          id: data.id,
          type: 'draw',
          tool: data.tool,
          points: [data.point],
          createdAt: data.createdAt
        };
        pages[currentPageId].strokes.push(strokeData);
        wss.clients.forEach(client => {
          if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
        });
      } else if (data.type === 'move') {
        if (!pages[currentPageId]) return;
        const stroke = pages[currentPageId].strokes.find(s => s.id === data.id);
        if (stroke) stroke.points.push(data.point);
        wss.clients.forEach(client => {
          if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
        });
      } else if (data.type === 'end') {
        wss.clients.forEach(client => {
          if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
        });
      } else if (data.type === 'erase') {
        if (!pages[currentPageId]) return;
        pages[currentPageId].strokes = pages[currentPageId].strokes.filter(s => s.id !== data.id);
        wss.clients.forEach(client => {
          if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
        });
      } else if (data.type === 'clear') {
        if (!pages[currentPageId]) return;
        pages[currentPageId].strokes = [];
        wss.clients.forEach(client => {
          if (client.readyState === 1) client.send(JSON.stringify({ type: 'clear' }));
        });
      } else if (data.type === 'page-add') {
        const newId = 'page-' + Date.now();
        pages[newId] = { size: data.size, strokes: [] };
        currentPageId = newId;
        const msg = JSON.stringify({ type: 'page-sync', pages, currentPageId });
        wss.clients.forEach(client => {
          if (client.readyState === 1) client.send(msg);
        });
      } else if (data.type === 'page-switch') {
        if (pages[data.pageId]) {
          currentPageId = data.pageId;
          const msg = JSON.stringify({ type: 'page-sync', pages, currentPageId });
          wss.clients.forEach(client => {
            if (client.readyState === 1) client.send(msg);
          });
        }
      } else if (data.type === 'set-bg') {
        if (pages[data.pageId]) {
          pages[data.pageId].bgImage = data.bgImage;
          wss.clients.forEach(client => {
            if (client !== ws && client.readyState === 1) client.send(JSON.stringify(data));
          });
        }
      } else if (data.type === 'page-size-change') {
        if (pages[data.pageId]) {
          pages[data.pageId].size = data.size;
          const msg = JSON.stringify({ type: 'page-sync', pages, currentPageId });
          wss.clients.forEach(client => {
            if (client.readyState === 1) client.send(msg);
          });
        }
      }
    } catch (e) {
      console.error('Error parsing message', e);
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
  });
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
