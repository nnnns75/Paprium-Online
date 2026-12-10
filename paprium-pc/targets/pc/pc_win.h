/* Copyright (C) 2026 Marsupial Solutions LLC, and the Paprium Online changes (C) 2026 nnnns75
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Paprium Online: the few parts of Windows the PC program uses, for a Linux build. On Windows this is <windows.h> and nothing else.
 * On Linux each call is put on its POSIX counterpart, with Windows' meaning: GetLastError gives Windows' codes for the errors the
 * program tells apart (file not found, path not found, access denied), times count in nanoseconds, a "module" is a dlopen handle.
 * Wide strings: on Linux the program keeps UTF-8 everywhere, so MultiByteToWideChar copies the bytes one to a wchar_t, and each W
 * call turns them back into bytes.
 */
#ifndef PC_WIN_H
#define PC_WIN_H

/* The folder separator. */
#ifdef _WIN32
#define PC_SEP '\\'
#define PC_SEP_S "\\"
#else
#define PC_SEP '/'
#define PC_SEP_S "/"
#endif

#ifdef _WIN32
#include <windows.h>
#else

#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>
#include <wchar.h>

#define _WINDOWS_ 1             /* pc_fiber.h: the host's calls are declared here */
#define WINAPI
#define CALLBACK
typedef uint32_t DWORD;
typedef int32_t LONG;
typedef int BOOL;
typedef unsigned int UINT;
typedef void *HANDLE;
typedef void *HMODULE;
typedef void *HINSTANCE;
typedef void *LPVOID;
typedef void (*FARPROC)(void);
typedef DWORD (*LPTHREAD_START_ROUTINE)(void *);
#ifndef TRUE
#define TRUE 1
#define FALSE 0
#endif
#ifndef MAX_PATH
#define MAX_PATH 1024
#endif
#define INVALID_HANDLE_VALUE ((HANDLE)(intptr_t)-1)
#define INVALID_FILE_ATTRIBUTES ((DWORD)-1)
#define FILE_ATTRIBUTE_READONLY 0x1u
#define FILE_ATTRIBUTE_DIRECTORY 0x10u
#define FILE_ATTRIBUTE_NORMAL 0x80u
#define ERROR_SUCCESS 0u
#define ERROR_FILE_NOT_FOUND 2u
#define ERROR_PATH_NOT_FOUND 3u
#define ERROR_ACCESS_DENIED 5u
#define ERROR_NOT_ENOUGH_MEMORY 8u
#define ERROR_WRITE_FAULT 29u
#define ERROR_READ_FAULT 30u
#define ERROR_SHARING_VIOLATION 32u
#define ERROR_LOCK_VIOLATION 33u
#define ERROR_HANDLE_DISK_FULL 39u
#define ERROR_INVALID_PARAMETER 87u
#define ERROR_DISK_FULL 112u
#define ERROR_INVALID_NAME 123u
#define ERROR_MOD_NOT_FOUND 126u
#define ERROR_PROC_NOT_FOUND 127u
#define ERROR_BAD_EXE_FORMAT 193u
#define ERROR_FILENAME_EXCED_RANGE 206u
#define MOVEFILE_REPLACE_EXISTING 1u
#define MOVEFILE_WRITE_THROUGH 8u
#define SEM_FAILCRITICALERRORS 1u
#define SEM_NOOPENFILEERRORBOX 0x8000u
#define LOAD_WITH_ALTERED_SEARCH_PATH 8u
#define CP_UTF8 65001u
#define MB_ERR_INVALID_CHARS 8u
#define INFINITE 0xFFFFFFFFu

static __thread DWORD pc_win_last_error;

static inline DWORD pc_win_code_of_errno(int e)
{
    switch (e) {
    case 0: return ERROR_SUCCESS;
    case ENOENT: return ERROR_FILE_NOT_FOUND;
    case ENOTDIR: return ERROR_PATH_NOT_FOUND;
    case EACCES: case EPERM: case EROFS: return ERROR_ACCESS_DENIED;
    case ENOMEM: return ERROR_NOT_ENOUGH_MEMORY;
    case ENOSPC: return ERROR_DISK_FULL;
    case ENAMETOOLONG: return ERROR_FILENAME_EXCED_RANGE;
    case EBUSY: case ETXTBSY: return ERROR_SHARING_VIOLATION;
    case EIO: return ERROR_READ_FAULT;
    default: return 1000u + (DWORD)e;
    }
}
static inline DWORD GetLastError(void) { return pc_win_last_error; }
static inline void SetLastError(DWORD c) { pc_win_last_error = c; }
static inline void pc_win_from_errno(void) { pc_win_last_error = pc_win_code_of_errno(errno); }
#define _doserrno (pc_win_code_of_errno(errno))

/* Words for an error code: errno's own when the code came from one. */
static inline DWORD pc_win_format(DWORD code, char *out, DWORD size)
{
    const char *t;
    switch (code) {
    case ERROR_FILE_NOT_FOUND: t = "The file was not found."; break;
    case ERROR_PATH_NOT_FOUND: t = "The path was not found."; break;
    case ERROR_ACCESS_DENIED: t = "Access is denied."; break;
    case ERROR_NOT_ENOUGH_MEMORY: t = "Not enough memory."; break;
    case ERROR_DISK_FULL: t = "The disk is full."; break;
    case ERROR_MOD_NOT_FOUND: t = "The library could not be loaded."; break;
    default: t = code >= 1000u ? strerror((int)(code - 1000u)) : "An error happened."; break;
    }
    snprintf(out, size, "%s", t);
    return (DWORD)strlen(out);
}
#define FORMAT_MESSAGE_FROM_SYSTEM 0x1000u
#define FORMAT_MESSAGE_IGNORE_INSERTS 0x200u
#define FormatMessageA(flags, source, code, lang, out, size, args) pc_win_format((code), (out), (size))

/* ---- files */
static inline DWORD GetFileAttributesA(const char *path)
{
    struct stat st;
    if (stat(path, &st) != 0) {
        pc_win_from_errno();
        return INVALID_FILE_ATTRIBUTES;
    }
    pc_win_last_error = 0;
    return S_ISDIR(st.st_mode) ? FILE_ATTRIBUTE_DIRECTORY : (access(path, W_OK) == 0 ? FILE_ATTRIBUTE_NORMAL : FILE_ATTRIBUTE_READONLY);
}

static inline void pc_win_narrow(const wchar_t *w, char *out, size_t size)
{
    size_t i;
    for (i = 0; i + 1 < size && w[i]; i++)
        out[i] = (char)w[i];
    out[i] = 0;
}
static inline int MultiByteToWideChar(UINT cp, DWORD flags, const char *s, int n, wchar_t *out, int room)
{
    int i;
    (void)cp; (void)flags; (void)n;
    for (i = 0; i < room; i++) {
        out[i] = (wchar_t)(unsigned char)s[i];
        if (!s[i])
            return i + 1;
    }
    return 0;
}
static inline DWORD GetFileAttributesW(const wchar_t *w)
{
    char p[4096];
    pc_win_narrow(w, p, sizeof(p));
    return GetFileAttributesA(p);
}

static inline BOOL MoveFileExA(const char *from, const char *to, DWORD flags)
{
    (void)flags;
    if (rename(from, to) != 0) {
        pc_win_from_errno();
        return FALSE;
    }
    {   /* the folder's entry too, as MOVEFILE_WRITE_THROUGH asks */
        char dir[4096];
        char *slash;
        int fd;
        snprintf(dir, sizeof(dir), "%s", to);
        slash = strrchr(dir, '/');
        if (slash) {
            *slash = 0;
            fd = open(dir[0] ? dir : "/", O_RDONLY);
            if (fd >= 0) {
                fsync(fd);
                close(fd);
            }
        }
    }
    return TRUE;
}
static inline BOOL DeleteFileA(const char *path)
{
    if (unlink(path) != 0) {
        pc_win_from_errno();
        return FALSE;
    }
    return TRUE;
}
#define _commit(fd) fsync(fd)
#define _fileno(f) fileno(f)

static inline DWORD GetFullPathNameA(const char *path, DWORD size, char *out, char **part)
{
    char cwd[4096];
    (void)part;
    if (path[0] == '/')
        snprintf(out, size, "%s", path);
    else if (getcwd(cwd, sizeof(cwd)))
        snprintf(out, size, "%s/%s", cwd, path);
    else
        return 0;
    return (DWORD)strlen(out);
}

/* The program's own path. */
static inline DWORD GetModuleFileNameA(HMODULE m, char *out, DWORD size)
{
    ssize_t n;
    (void)m;
    n = readlink("/proc/self/exe", out, size ? size - 1 : 0);
    if (n <= 0) {
        pc_win_from_errno();
        return 0;
    }
    out[n] = 0;
    return (DWORD)n;
}

static inline DWORD GetEnvironmentVariableA(const char *name, char *out, DWORD size)
{
    const char *v = getenv(name);
    if (!v) {
        pc_win_last_error = 203u;
        return 0;
    }
    if (strlen(v) + 1 > size)
        return (DWORD)strlen(v) + 1;
    snprintf(out, size, "%s", v);
    return (DWORD)strlen(v);
}

/* ---- libraries */
static inline HMODULE pc_win_dlopen(const char *path)
{
    HMODULE h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (!h) {
        const char *why = dlerror();
        struct stat st;
        pc_win_last_error = stat(path, &st) != 0 ? ERROR_MOD_NOT_FOUND : (why && strstr(why, "ELF") ? ERROR_BAD_EXE_FORMAT : ERROR_PROC_NOT_FOUND);
        if (why)
            fprintf(stderr, "dlopen %s: %s\n", path, why);
    }
    return h;
}
#define LoadLibraryA(p) pc_win_dlopen(p)
#define LoadLibraryExA(p, h, f) pc_win_dlopen(p)
static inline HMODULE LoadLibraryExW(const wchar_t *w, HANDLE h, DWORD f)
{
    char p[4096];
    (void)h; (void)f;
    pc_win_narrow(w, p, sizeof(p));
    return pc_win_dlopen(p);
}
#define GetProcAddress(m, name) ((FARPROC)dlsym((m), (name)))
#define FreeLibrary(m) dlclose(m)
#define GetModuleHandleA(n) ((HMODULE)0)
static inline UINT SetErrorMode(UINT m) { (void)m; return 0; }
static inline UINT GetErrorMode(void) { return 0; }

/* ---- time */
typedef union LARGE_INTEGER {
    long long QuadPart;
    struct { DWORD LowPart; LONG HighPart; } u;
} LARGE_INTEGER;
static inline BOOL QueryPerformanceCounter(void *t)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    *(long long *)t = (long long)ts.tv_sec * 1000000000ll + ts.tv_nsec;
    return TRUE;
}
static inline BOOL QueryPerformanceFrequency(void *f)
{
    *(long long *)f = 1000000000ll;
    return TRUE;
}
static inline void Sleep(DWORD ms)
{
    struct timespec ts;
    ts.tv_sec = ms / 1000u;
    ts.tv_nsec = (long)(ms % 1000u) * 1000000l;
    while (nanosleep(&ts, &ts) != 0 && errno == EINTR) {
    }
}
static inline UINT timeBeginPeriod(UINT p) { (void)p; return 0; }
static inline UINT timeEndPeriod(UINT p) { (void)p; return 0; }

/* ---- threads */
typedef struct PcWinThread {
    pthread_t id;
    DWORD (*fn)(void *);
    void *arg;
} PcWinThread;
static inline void *pc_win_thread_main(void *p)
{
    PcWinThread *t = (PcWinThread *)p;
    t->fn(t->arg);
    return NULL;
}
static inline HANDLE CreateThread(void *attr, size_t stack, DWORD (*fn)(void *), void *arg, DWORD flags, DWORD *id)
{
    PcWinThread *t = (PcWinThread *)calloc(1, sizeof(*t));
    pthread_attr_t a;
    (void)attr; (void)flags; (void)id;
    if (!t)
        return NULL;
    t->fn = fn;
    t->arg = arg;
    pthread_attr_init(&a);
    if (stack)
        pthread_attr_setstacksize(&a, stack < 65536u ? 65536u : stack);
    if (pthread_create(&t->id, &a, pc_win_thread_main, t) != 0) {
        pthread_attr_destroy(&a);
        free(t);
        return NULL;
    }
    pthread_attr_destroy(&a);
    return t;
}
static inline DWORD WaitForSingleObject(HANDLE h, DWORD ms)
{
    PcWinThread *t = (PcWinThread *)h;
    struct timespec until;
    if (!t)
        return 0;
    if (ms == INFINITE) {
        if (pthread_join(t->id, NULL) != 0)
            return 0xFFFFFFFFu;
        t->fn = NULL;
        return 0;
    }
    clock_gettime(CLOCK_REALTIME, &until);
    until.tv_sec += ms / 1000u;
    until.tv_nsec += (long)(ms % 1000u) * 1000000l;
    if (until.tv_nsec >= 1000000000l) {
        until.tv_sec++;
        until.tv_nsec -= 1000000000l;
    }
    if (pthread_timedjoin_np(t->id, NULL, &until) == 0) {
        t->fn = NULL;
        return 0;
    }
    return 0x102u;      /* WAIT_TIMEOUT */
}
static inline BOOL CloseHandle(HANDLE h)
{
    PcWinThread *t = (PcWinThread *)h;
    if (t && t->fn)
        pthread_detach(t->id);
    free(t);
    return TRUE;
}
#define _stricmp strcasecmp
#define _strnicmp strncasecmp
#define ExitProcess(code) exit((int)(code))
static inline long long _filelengthi64(int fd)
{
    struct stat st;
    return fstat(fd, &st) == 0 ? (long long)st.st_size : -1;
}
#define InterlockedExchange(p, v) __atomic_exchange_n((p), (v), __ATOMIC_SEQ_CST)

#endif /* _WIN32 */
#endif /* PC_WIN_H */
