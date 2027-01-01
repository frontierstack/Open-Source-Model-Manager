import java.io.*;
import java.lang.reflect.Method;
import java.security.Permission;
import java.util.*;
import java.util.zip.*;
import org.objectweb.asm.*;

/**
 * Recovers the strings a Java program hides behind decryptor calls
 * (Allatori, Zelix, Stringer and their relatives), including decryptors
 * whose key depends on the CALLING class and method.
 *
 * How: every call of a static method that takes only constants and returns a
 * String is recorded. For each calling method M of class C a small static
 * method with the SAME NAME is added to C; it does nothing but pass two
 * constants to the decryptor. Called from there, the decryptor sees C and M on
 * the stack, exactly as in the original program. Nothing else of the program
 * is called. Loading a class runs its static initialiser, which is where these
 * programs build their string tables; a security manager refuses processes,
 * network, exit and file changes while that happens.
 *
 * usage: java -Djava.security.manager=allow -cp asm.jar:. StringHarness in.jar out.json
 */
public class StringHarness {
    static final class Site { String owner, method, tOwner, tName, tDesc; Object a, b; String result, error; }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        for (int n; (n = in.read(buf)) > 0; ) bo.write(buf, 0, n);
        return bo.toByteArray();
    }

    static boolean isConstInt(Object c) { return c instanceof Integer; }

    public static void main(String[] argv) throws Exception {
        String jar = argv[0], outPath = argv[1];
        resultOut = new FileOutputStream(outPath);
        PrintStream sink = new PrintStream(new OutputStream() { @Override public void write(int x) { } });
        System.setOut(sink);
        System.setErr(sink);
        long deadline = System.currentTimeMillis() + (argv.length > 2 ? Long.parseLong(argv[2]) : 120) * 1000L;
        final Map<String, byte[]> classes = new LinkedHashMap<>();
        final Map<String, byte[]> resources = new HashMap<>();
        try (ZipFile z = new ZipFile(jar)) {
            for (Enumeration<? extends ZipEntry> e = z.entries(); e.hasMoreElements(); ) {
                ZipEntry en = e.nextElement();
                if (en.isDirectory() || en.getSize() > (32L << 20)) continue;
                byte[] data = readAll(z.getInputStream(en));
                if (en.getName().endsWith(".class") && data.length > 8 && (data[0] & 0xff) == 0xCA) classes.put(en.getName().substring(0, en.getName().length() - 6), data);
                else if (data.length < (4 << 20)) resources.put(en.getName(), data);
            }
        }
        // 1. call sites: constants pushed, then INVOKESTATIC (..)Ljava/lang/String;
        final List<Site> sites = new ArrayList<>();
        final Map<String, Integer> targetCount = new HashMap<>();
        for (Map.Entry<String, byte[]> ce : classes.entrySet()) {
            final String owner = ce.getKey();
            ClassReader cr;
            try { cr = new ClassReader(ce.getValue()); } catch (Throwable t) { continue; }
            try {
                cr.accept(new ClassVisitor(Opcodes.ASM9) {
                    @Override public MethodVisitor visitMethod(int acc, final String mname, String mdesc, String sig, String[] ex) {
                        return new MethodVisitor(Opcodes.ASM9) {
                            final Deque<Object> consts = new ArrayDeque<>();
                            void push(Object o) { consts.addLast(o); while (consts.size() > 2) consts.removeFirst(); }
                            void clear() { consts.clear(); }
                            @Override public void visitInsn(int op) {
                                if (op >= Opcodes.ICONST_M1 && op <= Opcodes.ICONST_5) push(op - Opcodes.ICONST_0); else clear();
                            }
                            @Override public void visitIntInsn(int op, int v) { if (op == Opcodes.BIPUSH || op == Opcodes.SIPUSH) push(v); else clear(); }
                            @Override public void visitLdcInsn(Object v) { if (v instanceof Integer || v instanceof String) push(v); else clear(); }
                            @Override public void visitMethodInsn(int op, String o, String n, String d, boolean itf) {
                                if (op == Opcodes.INVOKESTATIC && d.endsWith(")Ljava/lang/String;") && !o.startsWith("java/") && !o.startsWith("kotlin/")) {
                                    Object[] c = consts.toArray();
                                    Site s = null;
                                    if (d.equals("(II)Ljava/lang/String;") && c.length == 2 && isConstInt(c[0]) && isConstInt(c[1])) { s = new Site(); s.a = c[0]; s.b = c[1]; }
                                    else if (d.equals("(I)Ljava/lang/String;") && c.length >= 1 && isConstInt(c[c.length - 1])) { s = new Site(); s.a = c[c.length - 1]; }
                                    else if (d.equals("(Ljava/lang/String;)Ljava/lang/String;") && c.length >= 1 && c[c.length - 1] instanceof String) { s = new Site(); s.a = c[c.length - 1]; }
                                    else if (d.equals("(Ljava/lang/String;I)Ljava/lang/String;") && c.length == 2 && c[0] instanceof String && isConstInt(c[1])) { s = new Site(); s.a = c[0]; s.b = c[1]; }
                                    else if (d.equals("(ILjava/lang/String;)Ljava/lang/String;") && c.length == 2 && isConstInt(c[0]) && c[1] instanceof String) { s = new Site(); s.a = c[0]; s.b = c[1]; }
                                    if (s != null) {
                                        s.owner = owner; s.method = mname; s.tOwner = o; s.tName = n; s.tDesc = d;
                                        sites.add(s);
                                        targetCount.merge(o + "." + n + d, 1, Integer::sum);
                                    }
                                }
                                clear();
                            }
                            @Override public void visitVarInsn(int a, int b) { clear(); }
                            @Override public void visitTypeInsn(int a, String b) { clear(); }
                            @Override public void visitFieldInsn(int a, String b, String c, String d) { clear(); }
                            @Override public void visitJumpInsn(int a, Label b) { clear(); }
                            @Override public void visitLabel(Label l) { }
                            @Override public void visitInvokeDynamicInsn(String a, String b, Handle c, Object... d) { clear(); }
                            @Override public void visitIincInsn(int a, int b) { clear(); }
                        };
                    }
                }, ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
            } catch (Throwable t) { /* a class ASM cannot read is skipped */ }
        }
        // decryptors = targets called with constants in 6+ places
        final Set<String> decryptors = new HashSet<>();
        for (Map.Entry<String, Integer> e : targetCount.entrySet()) if (e.getValue() >= 6) decryptors.add(e.getKey());
        sites.removeIf(s -> !decryptors.contains(s.tOwner + "." + s.tName + s.tDesc));
        final Set<String> decryptorOwners = new HashSet<>();
        for (Site s : sites) decryptorOwners.add(s.tOwner);

        // 2. add the stand-in callers; make decryptors reachable
        final Map<String, Set<String>> standIns = new HashMap<>();       // owner -> "method|tOwner|tName|tDesc"
        for (Site s : sites) if (!s.method.startsWith("<")) standIns.computeIfAbsent(s.owner, k -> new LinkedHashSet<>()).add(s.method + "|" + s.tOwner + "|" + s.tName + "|" + s.tDesc);
        final Map<String, byte[]> patched = new HashMap<>();
        Set<String> touch = new HashSet<>(standIns.keySet());
        touch.addAll(decryptorOwners);
        for (String owner : touch) {
            try {
                ClassReader cr = new ClassReader(classes.get(owner));
                ClassWriter cw = new ClassWriter(0);
                final Set<String> add = standIns.getOrDefault(owner, Collections.emptySet());
                cr.accept(new ClassVisitor(Opcodes.ASM9, cw) {
                    @Override public void visit(int v, int acc, String n, String sig, String sup, String[] itf) {
                        super.visit(v, (acc | Opcodes.ACC_PUBLIC) & ~(Opcodes.ACC_PRIVATE | Opcodes.ACC_PROTECTED), n, sig, sup, itf);
                    }
                    @Override public MethodVisitor visitMethod(int acc, String n, String d, String sig, String[] ex) {
                        if (decryptors.contains(owner + "." + n + d)) acc = (acc | Opcodes.ACC_PUBLIC) & ~(Opcodes.ACC_PRIVATE | Opcodes.ACC_PROTECTED);
                        return super.visitMethod(acc, n, d, sig, ex);
                    }
                    @Override public void visitEnd() {
                        int k = 0;
                        for (String spec : add) {
                            String[] p = spec.split("\\|");
                            String tDesc = p[3];
                            // same NAME as the real caller; the descriptor gets a marker (a trailing long)
                            String desc = tDesc.replace(")Ljava/lang/String;", "J)Ljava/lang/String;");
                            MethodVisitor mv = super.visitMethod(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC | Opcodes.ACC_SYNTHETIC, p[0], desc, null, null);
                            mv.visitCode();
                            int slot = 0;
                            Type[] args = Type.getArgumentTypes(tDesc);
                            for (Type t : args) { mv.visitVarInsn(t.getOpcode(Opcodes.ILOAD), slot); slot += t.getSize(); }
                            mv.visitMethodInsn(Opcodes.INVOKESTATIC, p[1], p[2], tDesc, false);
                            mv.visitInsn(Opcodes.ARETURN);
                            mv.visitMaxs(Math.max(2, slot), slot + 2);
                            mv.visitEnd();
                            k++;
                        }
                        super.visitEnd();
                    }
                }, 0);
                patched.put(owner, cw.toByteArray());
            } catch (Throwable t) { /* leave the class as it is */ }
        }

        // 3. a loader over the jar with the patched classes
        ClassLoader loader = new ClassLoader(ClassLoader.getPlatformClassLoader()) {
            @Override protected Class<?> findClass(String name) throws ClassNotFoundException {
                String key = name.replace('.', '/');
                byte[] b = patched.containsKey(key) ? patched.get(key) : classes.get(key);
                if (b == null) throw new ClassNotFoundException(name);
                return defineClass(name, b, 0, b.length);
            }
            @Override public InputStream getResourceAsStream(String name) {
                byte[] b = resources.get(name.startsWith("/") ? name.substring(1) : name);
                return b == null ? null : new ByteArrayInputStream(b);
            }
        };
        try {
            System.setSecurityManager(new SecurityManager() {
                @Override public void checkPermission(Permission p) { }
                @Override public void checkPermission(Permission p, Object c) { }
                @Override public void checkExec(String cmd) { throw new SecurityException("processes are not started here"); }
                @Override public void checkExit(int status) { if (!finished) throw new SecurityException("exit refused"); }
                @Override public void checkConnect(String host, int port) { throw new SecurityException("no network"); }
                @Override public void checkConnect(String host, int port, Object c) { throw new SecurityException("no network"); }
                @Override public void checkListen(int port) { throw new SecurityException("no network"); }
                @Override public void checkWrite(String file) { throw new SecurityException("no file changes"); }
                @Override public void checkDelete(String file) { throw new SecurityException("no file changes"); }
                @Override public void checkLink(String lib) { throw new SecurityException("no native libraries"); }
            });
        } catch (Throwable t) { /* a JVM without a security manager: the sandbox is the boundary */ }

        // 4. ask the decryptors
        int ok = 0, failed = 0, skipped = 0;
        Map<String, Class<?>> loaded = new HashMap<>();
        Set<String> deadClasses = new HashSet<>();
        for (Site s : sites) {
            if (System.currentTimeMillis() > deadline) { s.error = "time limit"; skipped++; continue; }
            if (s.method.startsWith("<")) { s.error = "called from " + s.method + " (cannot be reproduced)"; skipped++; continue; }
            if (deadClasses.contains(s.owner)) { s.error = "class could not be loaded"; failed++; continue; }
            try {
                Class<?> c = loaded.get(s.owner);
                if (c == null) { c = Class.forName(s.owner.replace('/', '.'), true, loader); loaded.put(s.owner, c); }
                String desc = s.tDesc.replace(")Ljava/lang/String;", "J)Ljava/lang/String;");
                Type[] at = Type.getArgumentTypes(desc);
                Class<?>[] pt = new Class<?>[at.length];
                Object[] av = new Object[at.length];
                Object[] given = s.b == null ? new Object[]{s.a} : new Object[]{s.a, s.b};
                for (int i = 0; i < at.length; i++) {
                    if (at[i].getSort() == Type.INT) pt[i] = int.class; else if (at[i].getSort() == Type.LONG) pt[i] = long.class; else pt[i] = String.class;
                    av[i] = i < given.length ? given[i] : (Object) Long.valueOf(0L);
                }
                Method m = c.getDeclaredMethod(s.method, pt);
                m.setAccessible(true);
                Object r = m.invoke(null, av);
                s.result = r == null ? null : r.toString();
                if (s.result != null) ok++; else failed++;
            } catch (java.lang.reflect.InvocationTargetException ite) {
                Throwable t = ite.getCause() == null ? ite : ite.getCause();
                s.error = t.getClass().getSimpleName() + ": " + String.valueOf(t.getMessage());
                failed++;
            } catch (LinkageError | ClassNotFoundException le) {
                deadClasses.add(s.owner);
                s.error = le.getClass().getSimpleName() + ": " + String.valueOf(le.getMessage());
                failed++;
            } catch (Throwable t) {
                s.error = t.getClass().getSimpleName() + ": " + String.valueOf(t.getMessage());
                failed++;
            }
        }

        // 5. JSON out (written by hand: no library on the class path)
        StringBuilder sb = new StringBuilder(1 << 16);
        sb.append("{\"decryptors\":[");
        int i = 0;
        for (String d : decryptors) { if (i++ > 0) sb.append(','); sb.append(q(d)).append(""); }
        sb.append("],\"sites\":").append(sites.size()).append(",\"decoded\":").append(ok).append(",\"failed\":").append(failed).append(",\"skipped\":").append(skipped).append(",\"strings\":[");
        i = 0;
        for (Site s : sites) {
            if (i++ > 0) sb.append(',');
            sb.append("{\"class\":").append(q(s.owner)).append(",\"method\":").append(q(s.method)).append(",\"fn\":").append(q(s.tName))
              .append(",\"a\":").append(s.a instanceof String ? q((String) s.a) : String.valueOf(s.a))
              .append(",\"b\":").append(s.b == null ? "null" : s.b instanceof String ? q((String) s.b) : String.valueOf(s.b));
            if (s.result != null) sb.append(",\"s\":").append(q(s.result));
            if (s.error != null) sb.append(",\"error\":").append(q(s.error.length() > 160 ? s.error.substring(0, 160) : s.error));
            sb.append('}');
        }
        sb.append("]}");
        resultOut.write(sb.toString().getBytes("UTF-8"));
        resultOut.flush();
        resultOut.close();
        finished = true;
        Runtime.getRuntime().halt(0);      // threads the loaded classes may have started do not keep it alive
    }

    // Opened before the security manager (which refuses file writes) is set;
    // what the loaded classes print goes nowhere.
    static OutputStream resultOut;
    static volatile boolean finished;

    static String q(String s) {
        StringBuilder b = new StringBuilder(s.length() + 8).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20 || c > 0x7e) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }
}
