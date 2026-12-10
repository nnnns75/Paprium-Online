/* Copyright (C) 2026 nnnns75 (Paprium Online)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The current fiber, and where a new fiber starts: see pc_fiber.h. Linux only. */
#ifndef _WIN32
#include <stdio.h>
#include "pc_fiber.h"

PcFiberRec *pc_fiber_now;

void pc_fiber_entry(void)
{
    pc_fiber_now->start(NULL);
    fprintf(stderr, "a fiber returned\n");     /* a fiber never returns, as on Windows, where that ends the thread */
    abort();
}
#endif
