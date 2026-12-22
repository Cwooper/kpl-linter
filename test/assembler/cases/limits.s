! The warnings that need a file without errors.
small	=	1000
large	=	40000
	.data
far:	.skip	10000000
near:	nop
	jmp	far
	jmp	near
	jmp	start
	.text
_entry:
start:	add	r1,32767,r1
	add	r1,32768,r1
	add	r1,-32768,r1
	add	r1,-32769,r1
	add	r1,0xffff8000,r1
	add	r1,large,r1
	add	r1,small * small,r1
	add	r1,start + 100000,r1
	load	[r1+large],r2
	store	r1,[r2+large]
	fload	[r1+large],f2
	fstore	f1,[r2+large]
	readu	r1,[r2+large]
	readu	r1,[r2]
	writeu	[r1+large],r2
	syscall	large
	syscall	r1+large
	mov	large,r1
	mov	"abcd",r1
	cmp	r1,large
	btst	large,r1
	bset	large,r1
	set	large,r1
	ldaddr	large,r1
	sethi	large,r1
	sethi	0x12340000,r1
	sethi	(0x1234),r1
	sethi	0x1234 + 0,r1
	setlo	0xffff,r1
	setlo	0x10000,r1
	setlo	-1,r1
	setlo	large * 4,r1
	.byte	1000
	.byte	1
	nop
	.align
	.skip	8388608
	call	start
	call	end
	bne	start
	jmp	r1
	jmp	far
	.skip	8388608
end:	nop
