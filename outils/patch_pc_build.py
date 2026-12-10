# Paprium Online : rend targets/pc/pc_build.py capable de viser Linux ou Windows (PC_TARGET, PC_CC). Une seule fois.
import sys
p=sys.argv[1]; s=open(p).read()
def rep(old,new,cnt=1):
    global s
    assert s.count(old)==cnt, (s.count(old), old[:90])
    s=s.replace(old,new)
rep("""GCC = shutil.which('gcc') or r'C:\\msys64\\mingw64\\bin\\gcc.exe'
""","""# Paprium Online: two targets. PC_TARGET=windows|linux (by default the system this runs on), PC_CC the compiler (gcc, or a cross gcc/clang for
# Windows built on Linux), PC_WINDRES its resource compiler.
TARGET = os.environ.get('PC_TARGET') or ('windows' if os.name == 'nt' else 'linux')
WINDOWS = TARGET == 'windows'
EXE = '.exe' if WINDOWS else ''
GCC = os.environ.get('PC_CC') or shutil.which('gcc') or r'C:\\msys64\\mingw64\\bin\\gcc.exe'
""")
rep("""MACHINE = ('pc_clock', 'pc_vdp', 'pc_bus', 'pc_io', 'pc_z80', 'pc_save', 'pc_config', 'pc_scum', 'pc_addons', 'pc_brain', 'pc_rv32') + SOUND_Z""",
"""MACHINE = ('pc_clock', 'pc_vdp', 'pc_bus', 'pc_io', 'pc_z80', 'pc_save', 'pc_config', 'pc_scum', 'pc_addons', 'pc_brain', 'pc_rv32') + SOUND_Z
# Paprium Online: the game in line (pc_net.c), and on Linux the fibers' switch (pc_fiber.h).
MACHINE += ('pc_net',) + (() if WINDOWS else ('pc_fiber_linux',))""")
rep("""    r = subprocess.run([GCC, '-o', exe, '@' + rsp, '-Wl,--stack,67108864', '-lm'] + list(libs), capture_output=True, text=True, env=env())""",
"""    system = ['-Wl,--stack,67108864', '-lm', '-lws2_32'] if WINDOWS else ['-lm', '-ldl', '-lpthread']
    r = subprocess.run([GCC, '-o', exe, '@' + rsp] + system + list(libs), capture_output=True, text=True, env=env())""")
rep("""    for name in CART:
        jobs.append((os.path.join(HERE, name + '.c'), os.path.join(obj_dir, name + '.o'), flags, deps))
    return jobs""","""    for name in CART + (() if WINDOWS else ('pc_fiber_linux',)):
        jobs.append((os.path.join(HERE, name + '.c'), os.path.join(obj_dir, name + '.o'), flags, deps))
    if not WINDOWS:
        jobs.append((os.path.join(HERE, 'pc_fiber_linux.S'), os.path.join(obj_dir, 'pc_fiber_linux_s.o'), [], []))
    return jobs""")
rep("""    flags = ['-w', '-std=gnu11', opt, '-foptimize-sibling-calls', '-DPT_PC_BUILD', '-I', RUNTIME, '-I', HERE] + list(extra)
    deps = sorted(glob.glob(os.path.join(HERE, '*.h')) + glob.glob(os.path.join(RUNTIME, '*.h')))
    return [(os.path.join(HERE, n + '.c'), os.path.join(obj_dir, n + '.o'), flags, deps) for n in names]""",
"""    flags = ['-w', '-std=gnu11', opt, '-foptimize-sibling-calls', '-DPT_PC_BUILD', '-D_GNU_SOURCE', '-I', RUNTIME, '-I', HERE] + list(extra)
    deps = sorted(glob.glob(os.path.join(HERE, '*.h')) + glob.glob(os.path.join(RUNTIME, '*.h')))
    return [(os.path.join(HERE, n + '.c'), os.path.join(obj_dir, n + '.o'), flags, deps) for n in names]""")
rep("""    exe = os.path.join(out_dir, 'pc_boot_image.exe')
    link(objects, exe)
    return exe""","""    exe = os.path.join(out_dir, 'pc_boot_image' + EXE)
    link(objects, exe)
    return exe""")
rep('''def _sdl_folder(sdl_dir):
    """The SDL2 development folder holds include/SDL2, lib and bin, for one processor. A release's top folder is taken too."""
    for folder''','''def _sdl_folder(sdl_dir):
    """The SDL2 development folder holds include/SDL2, lib and bin, for one processor. A release's top folder is taken too.
    On Linux, "system" (or an empty name) is the system's SDL2, in /usr."""
    if not WINDOWS and sdl_dir in ('', 'system', None):
        return '/usr'
    for folder''')
rep("""    flags = ['-w', '-std=gnu11', opt, '-I', HERE, '-I', os.path.join(folder, 'include', 'SDL2')]
    deps = sorted(glob.glob(os.path.join(HERE, '*.h')))
    text = shader_text_file(obj_dir)""","""    flags = ['-w', '-std=gnu11', opt, '-D_GNU_SOURCE', '-I', HERE, '-I', os.path.join(folder, 'include', 'SDL2')]
    deps = sorted(glob.glob(os.path.join(HERE, '*.h')))
    text = shader_text_file(obj_dir)""")
rep('''def sdl_link_args(sdl_dir):
    return ['-L' + os.path.join(_sdl_folder(sdl_dir), 'lib'), '-lSDL2']''','''def sdl_link_args(sdl_dir):
    if not WINDOWS and _sdl_folder(sdl_dir) == '/usr':
        return ['-lSDL2']
    return ['-L' + os.path.join(_sdl_folder(sdl_dir), 'lib'), '-lSDL2']''')
rep('''    name = os.path.splitext(os.path.basename(manifest))[0]
    rc = os.path.join(obj_dir, name + '.rc')''','''    if not WINDOWS:
        return None
    name = os.path.splitext(os.path.basename(manifest))[0]
    rc = os.path.join(obj_dir, name + '.rc')''')
rep("""    windres = os.path.join(os.path.dirname(GCC), 'windres.exe')""","""    windres = os.environ.get('PC_WINDRES') or os.path.join(os.path.dirname(GCC), 'windres.exe')""")
rep("""GAME_EXE = 'pc_port.exe'""","""GAME_EXE = 'pc_port' + EXE""")
rep("""    objects += compile_jobs(window_jobs(os.path.join(obj, 'win'), opt, sdl_dir), workers)
    objects.append(manifest_object(os.path.join(HERE, 'pc_utf8.manifest'), os.path.join(obj, 'res')))
    exe_def = game_dll_def(os.path.join(obj, 'program.def'), exe_name, 'program')
    exe = os.path.join(out_dir, exe_name)
    link_shipped(objects, exe, [exe_def, '-Wl,-Map,' + exe + '.map'] + sdl_link_args(sdl_dir) + ['-lwinmm'])
    shutil.copy2(sdl_dll(sdl_dir), os.path.join(out_dir, 'SDL2.dll'))
    return exe""","""    objects += compile_jobs(window_jobs(os.path.join(obj, 'win'), opt, sdl_dir), workers)
    exe = os.path.join(out_dir, exe_name)
    if not WINDOWS:
        # Linux: the game library takes the runtime's names from the program itself, which exports them all (-rdynamic).
        objects += compile_jobs([(os.path.join(HERE, 'pc_fiber_linux.S'), os.path.join(obj, 'pc', 'pc_fiber_linux_s.o'), [], [])], 1)
        link_shipped(objects, exe, ['-rdynamic', '-Wl,-Map,' + exe + '.map'] + sdl_link_args(sdl_dir))
        return exe
    objects.append(manifest_object(os.path.join(HERE, 'pc_utf8.manifest'), os.path.join(obj, 'res')))
    exe_def = game_dll_def(os.path.join(obj, 'program.def'), exe_name, 'program')
    link_shipped(objects, exe, [exe_def, '-Wl,-Map,' + exe + '.map'] + sdl_link_args(sdl_dir) + ['-lwinmm'])
    shutil.copy2(sdl_dll(sdl_dir), os.path.join(out_dir, 'SDL2.dll'))
    return exe""")
rep('''    link(objects, exe, list(libs) + ['-Wl,--no-insert-timestamp'])
    twin = shipped(exe)
    os.makedirs(os.path.dirname(twin), exist_ok=True)''','''    twin = shipped(exe)
    os.makedirs(os.path.dirname(twin), exist_ok=True)
    if not WINDOWS:
        link(objects, exe, list(libs))
        link(objects, twin, [x for x in libs if not x.startswith('-Wl,-Map,')] + ['-s'])
        return twin
    link(objects, exe, list(libs) + ['-Wl,--no-insert-timestamp'])''')
rep("""    objects = compile_jobs(jobs, workers)
    objects.append(manifest_object(os.path.join(HERE, 'pc_utf8.manifest'), os.path.join(out_dir, 'obj_player', 'res')))
    exe = os.path.join(out_dir, 'pc_boot_image.exe')""","""    objects = compile_jobs(jobs, workers)
    res = manifest_object(os.path.join(HERE, 'pc_utf8.manifest'), os.path.join(out_dir, 'obj_player', 'res'))
    if res:
        objects.append(res)
    exe = os.path.join(out_dir, 'pc_boot_image' + EXE)""")
rep("""    libs = ['-lwinmm']
    if sdl_dir:""","""    libs = ['-lwinmm'] if WINDOWS else []
    if sdl_dir:""")
rep("""    exe = os.path.join(out_dir, 'pc_port.exe')
    link(objects, exe, libs)
    if sdl_dir:
        shutil.copy2(sdl_dll(sdl_dir), os.path.join(out_dir, 'SDL2.dll'))""","""    exe = os.path.join(out_dir, 'pc_port' + EXE)
    if not WINDOWS:
        objects += compile_jobs([(os.path.join(HERE, 'pc_fiber_linux.S'), os.path.join(obj, 'pc', 'pc_fiber_linux_s.o'), [], [])], 1)
    link(objects, exe, libs)
    if sdl_dir and WINDOWS:
        shutil.copy2(sdl_dll(sdl_dir), os.path.join(out_dir, 'SDL2.dll'))""")
open(p,'w').write(s)
print('ok')
