! In the style of what the KPL compiler writes; the assembler has nothing to
! say about it.
	.import	_putString
	.import	_heapInitialize
	.import	_runtimeErrorOverflow
	.text
	.export	_mainEntry
	.export	main
	.data
_Global_total:
	.word	0
_Global_half:
	.word	0x3fe00000		! double value = 0.5
	.word	0x00000000		! .
	.align
_StringConst_1:
	.word	5			! length
	.ascii	"done\n"
	.align
	.text
_mainEntry:
	set	_packageName,r2		! Get CheckVersion started
	set	0x8bca8188,r3		! .  hashVal = -1949662840
	call	_CheckVersion
	cmp	r1,0			! .
	be	_Label_1		! .
	ret				! .
_Label_1:				! .
	call	_heapInitialize
	jmp	main
_packageName:
	.ascii	"T\0"
	.align
_CheckVersion:
	.export	_CheckVersion
	set	0x8bca8188,r4
	cmp	r3,r4
	be	_Label_2
	set	_Message,r1
	call	_putString
	mov	1,r1
	ret	
_Label_2:
	mov	0,r1
	ret
_Message:	.ascii	"\nVERSION CONSISTENCY ERROR: \"T\"\n\n\0"
	.align
! 
! ===============  FUNCTION main  ===============
! 
main:
	push	r14
	mov	r15,r14
	push	r13
	set	_RoutineDescriptor_main,r1
	push	r1
	mov	6,r1
_Label_3:
	push	r0
	sub	r1,1,r1
	bne	_Label_3
	mov	7,r13		! source line 7
	mov	"\0\0FO",r10
	mov	1,r1
	store	r1,[r14+-24]
	set	100000,r1
	store	r1,[r14+-20]
	load	[r14+-24],r1
	store	r1,[r15+0]
	load	[r15],r1
	set	_Global_total,r1
	load	[r1],r1
	add	r1,r2,r1
	bvs	_runtimeErrorOverflow
	set	_Global_half,r1
	fload	[r1],f0
	fcmp	f0,f1
	bge	_Label_4
	set	_StringConst_1,r1
	storeb	r1,[r2+r3]
_Label_4:
	add	r15,28,r15
	pop	r13
	pop	r14
	ret
_RoutineDescriptor_main:
	.word	_packageName
	.word	_Label_5
	.word	24		! frame size = 24
	.word	-12
	.word	0
_Label_5:
	.byte	'I'
	.ascii	"i\0"
	.align
