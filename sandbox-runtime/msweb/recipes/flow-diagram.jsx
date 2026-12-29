import { useCallback } from 'react';
import { addEdge, Background, Controls, Handle, MiniMap, Position, ReactFlow, useEdgesState, useNodesState } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '@fontsource-variable/public-sans';

const TONE = { source: '#0f766e', step: '#1d4ed8', result: '#b45309' };
function Step({ data }) {
  return (
    <div style={{ padding: '12px 16px', borderRadius: 12, background: '#fff', border: `2px solid ${TONE[data.kind]}`, minWidth: 150, font: "500 14px 'Public Sans Variable', sans-serif" }}>
      {data.kind !== 'source' && <Handle type="target" position={Position.Left} />}
      <div style={{ color: TONE[data.kind], fontSize: 12 }}>{data.note}</div>{data.label}
      {data.kind !== 'result' && <Handle type="source" position={Position.Right} />}
    </div>
  );
}
const nodeTypes = { step: Step };
const node = (id, x, y, kind, label, note) => ({ id, type: 'step', position: { x, y }, data: { kind, label, note } });
const NODES = [node('a', 0, 60, 'source', 'Orders', 'Every minute'), node('b', 0, 200, 'source', 'Returns', 'Once a day'), node('c', 260, 130, 'step', 'Match to stock', 'By article number'), node('d', 520, 60, 'result', 'Pick list', 'Warehouse'), node('e', 520, 200, 'result', 'Reorder', 'Purchasing')];
const EDGES = [['a', 'c'], ['b', 'c'], ['c', 'd'], ['c', 'e']].map(([source, target]) => ({ id: source + target, source, target, animated: true }));

export default function App() {
  const [nodes, , onNodesChange] = useNodesState(NODES);
  const [edges, setEdges, onEdgesChange] = useEdgesState(EDGES);
  const onConnect = useCallback((c) => setEdges((e) => addEdge({ ...c, animated: true }, e)), [setEdges]);
  return (
    <div style={{ width: '100vw', height: '100dvh', background: '#f8fafc' }}>
      <ReactFlow nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} nodeTypes={nodeTypes} fitView>
        <Background gap={22} /><Controls /><MiniMap pannable zoomable />
      </ReactFlow>
    </div>
  );
}
