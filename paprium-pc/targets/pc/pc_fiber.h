/* Copyright (C) 2026 Marsupial Solutions LLC
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The one thing the firmware's turns need from the host: a second stack to switch to. Declared here by hand because <windows.h> and the firmware's headers do not mix.
 * One host now, Windows. Another host puts its own switch behind these calls.
 */
#ifndef PC_FIBER_H
#define PC_FIBER_H

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#ifdef _WIN32
#define PC_FIBER_CALL __attribute__((stdcall))
typedef void *PcFiber;

#ifndef _WINDOWS_       /* a file that holds <windows.h> has these already */
extern void *__attribute__((stdcall)) CreateFiberEx(size_t, size_t, unsigned long, void (__attribute__((stdcall)) *)(void *), void *);
extern void __attribute__((stdcall)) SwitchToFiber(void *);
extern void *__attribute__((stdcall)) ConvertThreadToFiber(void *);
extern int __attribute__((stdcall)) QueryPerformanceCounter(long long *);
extern int __attribute__((stdcall)) QueryPerformanceFrequency(long long *);
#endif

/* On x86-64 the current fiber sits in the thread block at gs:0x20. Same as what <windows.h> does for GetCurrentFiber. */
static inline void *pc_fiber_current(void)
{
    void *f;
    __asm__ __volatile__("movq %%gs:0x20, %0" : "=r"(f));
    return f;
}

static inline void pc_fiber_main_init(void) { ConvertThreadToFiber(NULL); }

static inline PcFiber pc_fiber_create(size_t commit, size_t reserve, void (PC_FIBER_CALL *start)(void *))
{
    return CreateFiberEx(commit, reserve, 1ul /* keep the floating point state */, start, NULL);
}

static inline void pc_fiber_switch(PcFiber f) { SwitchToFiber(f); }

static inline uint64_t pc_fiber_host_time(void)
{
    long long t = 0;
    QueryPerformanceCounter((void *)&t);
    return (uint64_t)t;
}

#else /* Paprium Online: Linux, x86-64 System V. A fiber is a stack and its saved stack pointer; the switch saves the callee-saved
         registers and the floating point control words (as CreateFiberEx's "keep the floating point state"), as Windows' does. */
#include <sys/mman.h>
#include <time.h>
#define PC_FIBER_CALL
typedef struct PcFiberRec {
    void *sp;
    void (*start)(void *);
} PcFiberRec;
typedef PcFiberRec *PcFiber;

extern PcFiberRec *pc_fiber_now;
void pc_fiber_swap(void **save_sp, void *load_sp);     /* pc_fiber_linux.S */
void pc_fiber_entry(void);

static inline void *pc_fiber_current(void) { return pc_fiber_now; }

static inline void pc_fiber_main_init(void)
{
    static PcFiberRec main_rec;
    if (!pc_fiber_now)
        pc_fiber_now = &main_rec;
}

static inline PcFiber pc_fiber_create(size_t commit, size_t reserve, void (*start)(void *))
{
    size_t size = reserve > commit ? reserve : commit;
    uint8_t *stack;
    uint64_t *sp;
    uint32_t mxcsr;
    uint16_t fcw;
    PcFiberRec *f = (PcFiberRec *)calloc(1, sizeof(*f));
    if (!f)
        return NULL;
    stack = (uint8_t *)mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (stack == (uint8_t *)MAP_FAILED) {
        free(f);
        return NULL;
    }
    __asm__ __volatile__("stmxcsr %0" : "=m"(mxcsr));
    __asm__ __volatile__("fnstcw %0" : "=m"(fcw));
    sp = (uint64_t *)(((uintptr_t)(stack + size)) & ~(uintptr_t)15);
    *--sp = 0;                          /* keeps the entry's stack as a call leaves it: 8 past a multiple of 16 */
    *--sp = (uint64_t)(uintptr_t)pc_fiber_entry;
    *--sp = 0; *--sp = 0; *--sp = 0; *--sp = 0; *--sp = 0; *--sp = 0;     /* rbp rbx r12 r13 r14 r15 */
    *--sp = mxcsr;
    *--sp = fcw;
    f->sp = sp;
    f->start = start;
    return f;
}

static inline void pc_fiber_switch(PcFiber to)
{
    PcFiberRec *from = pc_fiber_now;
    if (to == from)
        return;
    pc_fiber_now = to;
    pc_fiber_swap(&from->sp, to->sp);
}

static inline uint64_t pc_fiber_host_time(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}
#endif

#endif /* PC_FIBER_H */
