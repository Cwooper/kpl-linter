! Definitions, imports, exports, and names in the place of an op-code.
	.import	imported
	.import	alsoDefined
	.import	alsoExported
	.import
	.import	1
	.import	add
	.import	two names
	.export	defined
	.export	notDefined
	.export	alsoExported
	.export	equated
	.export	equatedToImport
	.export	"string"
	.text
defined: nop
alsoDefined:
	nop
defined:
	nop
defined	=	5
equated	=	defined + 4
equatedToImport = imported + 8
	call	imported
	call	imported+4
	call	equatedToImport
	call	equated
	call	missing
	call	missing + 1
	call	10
	set	missing,r1
	set	imported - defined,r1
	add	r1,imported * 2,r1
	.word	imported - imported
	.byte	missing
	defined	nop
	ad	r1,r2,r3
missingColon
r1:	nop
add:	nop
5:	nop
	r1
	5
	"string"
	,
	= 5
two:	labels:	nop
twice::	nop
alone:
