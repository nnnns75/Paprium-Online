/* Copyright (C) 2026 nnnns75 (Paprium Online)
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The fiber switch for Linux on x86-64 (System V): see pc_fiber.h. */
    .text
    .globl pc_fiber_swap
    .type pc_fiber_swap, @function
pc_fiber_swap:                  /* rdi: where to keep this stack pointer; rsi: the stack pointer to take */
    pushq %rbp
    pushq %rbx
    pushq %r12
    pushq %r13
    pushq %r14
    pushq %r15
    subq $16, %rsp
    stmxcsr 8(%rsp)
    fnstcw (%rsp)
    movq %rsp, (%rdi)
    movq %rsi, %rsp
    ldmxcsr 8(%rsp)
    fldcw (%rsp)
    addq $16, %rsp
    popq %r15
    popq %r14
    popq %r13
    popq %r12
    popq %rbx
    popq %rbp
    ret
    .size pc_fiber_swap, .-pc_fiber_swap
    .section .note.GNU-stack,"",@progbits
