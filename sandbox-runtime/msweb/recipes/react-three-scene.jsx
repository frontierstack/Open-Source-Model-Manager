import { useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, Environment, Float, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei';
import '@fontsource-variable/outfit';

const COLORS = ['#f97316', '#0ea5e9', '#22c55e', '#e11d48', '#facc15'];

function Block({ position, color, onPick, picked }) {
  const ref = useRef();
  const [hover, setHover] = useState(false);
  useFrame((_, dt) => {
    ref.current.rotation.y += dt * (picked ? 1.6 : 0.25);
    const s = hover ? 1.12 : 1;
    ref.current.scale.lerp({ x: s, y: s, z: s }, 0.15);
  });
  return (
    <Float speed={2} rotationIntensity={0.3} floatIntensity={0.6}>
      <RoundedBox ref={ref} args={[1, 1, 1]} radius={0.16} smoothness={6} position={position}
        onClick={onPick} onPointerOver={() => setHover(true)} onPointerOut={() => setHover(false)}>
        <meshPhysicalMaterial color={color} roughness={0.2} clearcoat={1} />
      </RoundedBox>
    </Float>
  );
}

export default function App() {
  const [picked, setPicked] = useState(2);
  return (
    <main style={{ height: '100dvh', background: '#f4efe6', fontFamily: "'Outfit Variable', sans-serif" }}>
      <Canvas camera={{ position: [0, 1.4, 6.5], fov: innerWidth < innerHeight ? 98 : 42 }} dpr={[1, 2]}>
        <ambientLight intensity={0.6} />
        <directionalLight position={[4, 6, 3]} intensity={1.6} />
        {COLORS.map((c, i) => <Block key={c} color={c} position={[(i - 2) * 1.5, 0, 0]} picked={picked === i} onPick={() => setPicked(i)} />)}
        <ContactShadows position={[0, -1.1, 0]} opacity={0.45} blur={2.4} far={3} />
        {/* A light rig built from shapes: no picture has to be loaded */}
        <Environment resolution={128}>
          <Lightformer intensity={3} position={[0, 4, 3]} scale={[8, 2, 1]} />
          <Lightformer intensity={1.5} position={[-5, 1, 2]} scale={[2, 4, 1]} />
        </Environment>
        <OrbitControls enablePan={false} minDistance={4} maxDistance={10} />
      </Canvas>
      <p style={{ position: 'fixed', insetInline: 0, bottom: 28, margin: 0, textAlign: 'center', fontSize: 18, color: '#3b342a' }}>
        Block {picked + 1} is selected. Click another one.
      </p>
    </main>
  );
}
