"""gdb_batch: GDB in batch mode over a workspace binary."""
import re
import shlex
import subprocess

from . import core
from .core import ToolError, clip, flag, number


@core.guarded
def gdb_batch(params):
    path = core.locate(params)
    det = core.detect(path)
    cmds = params.get('commands')
    if isinstance(cmds, str):
        cmds = [c for c in cmds.replace(';', '\n').splitlines()]
    cmds = [c.strip() for c in (cmds or []) if isinstance(c, str) and c.strip() and c.strip().lower() not in ('quit', 'q', 'exit')]
    if not cmds:
        cmds = ['info files', 'info functions']
    run = flag(params, 'run', 'execute')
    budget = number(params, 'max_chars', 'maxChars', default=core.DEFAULT_BUDGET, lo=1500, hi=80000)
    if run and det['kind'] != 'elf':
        raise ToolError('this sandbox is Linux and can only run Linux ELF programs; this file is %s' % {'pe': 'a Windows executable', 'dotnet': 'a .NET assembly', 'macho': 'a macOS executable'}.get(det['kind'], det['kind']),
                        hint='Analyse it statically: decompile / disassemble / hex_dump(address=...) need no run. gdb_batch without run=true still answers static questions.')
    if run and det.get('arch') != 'x86':
        raise ToolError('this sandbox runs x86 programs; the file is built for %s and cannot be executed here' % det.get('arch'),
                        hint='Use decompile / disassemble — they read every architecture without running the file.')
    args = params.get('args')
    if isinstance(args, str):
        t = core.text(args)
        args = shlex.split(t) if t else []
    elif not isinstance(args, (list, tuple)):
        args = []
    batch = ['set pagination off', 'set confirm off', 'set width 0', 'set disassembly-flavor intel']
    if run:
        if args:
            batch.append('set args ' + ' '.join(shlex.quote(str(a)) for a in args))
        batch += cmds
        if not any(re.match(r'^(run|r|start|starti)\b', c) for c in cmds):
            batch.append('run')
    else:
        batch += cmds
    argv = ['gdb', '-q', '-nx', '-batch']
    for c in batch:
        argv += ['-ex', c]
    argv.append(path)
    timeout = number(params, 'timeout', 'timeoutSeconds', default=90, lo=5, hi=600)
    try:
        r = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, errors='replace')
    except FileNotFoundError:
        raise ToolError('gdb is not installed in this sandbox image')
    except subprocess.TimeoutExpired:
        raise ToolError('gdb ran for %ds without finishing' % timeout,
                        hint='A running program is waiting (for input, a socket, a sleep). Set a breakpoint before that point, or drop run=true and inspect it statically.')
    out = (r.stdout or '').strip('\n')
    err = '\n'.join(l for l in (r.stderr or '').split('\n') if l.strip() and not re.search(r'warning: (Error disabling address space randomization|.*debuginfod|opening /proc)', l))
    res = {'success': True, 'ran': run}
    shown, cut = clip(out, budget, None)
    res['output'] = shown
    if cut:
        res['truncated'] = cut + ' Ask for less per call (a smaller range, fewer commands).'
    if err.strip():
        res['errors'] = err.strip()[-1500:]
    joined = out + '\n' + err
    hints = []
    if re.search(r'No symbol table is loaded|No symbol ".*" in current context|No function contains specified address', joined):
        hints.append('This file has no symbols for gdb. decompile(path, function="0x<address>") and disassemble(path, address="0x…") work from addresses and find functions themselves.')
    if re.search(r'Cannot access memory at address', joined) and not run:
        hints.append('Without running, gdb only sees what is stored in the file. hex_dump(path, address="0x…") reads file-backed memory by address.')
    if det['kind'] != 'elf' and not run and not out.strip():
        hints.append('gdb reads Windows and other non-Linux files poorly; decompile / disassemble / binary_info handle them.')
    if hints:
        res['hint'] = ' '.join(hints)
    return res
