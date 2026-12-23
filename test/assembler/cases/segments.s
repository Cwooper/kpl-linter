! Where labels, data, and instructions are allowed.
outside:
	.align
	.skip	0
	.skip	4
	.skip	outside
	.word	1
	nop
_entry:
equate	=	5
	.bss
_entry:
inBss:	.skip	10
	.align
aligned: .skip	equate
	.byte	1
	nop
	.data
before:	.byte	1
odd:	.word	2
	nop
	.align
	nop
	.skip	-5
	nop
	.align
behind:	.word	3
	.skip	behind - before
	.skip	behind
	.skip	behind foo
	.skip	notYet
	.skip	-notYet
	.skip	1 1
	.skip
notYet	=	4
	.text
	nop
_entry:	nop
label:	.text
label2:	.data
label3:	.bss
label4:	.align
label5:	.export	before
label6:	.import	other
	.text
label7:	.ascii	"abc"
label8:
	.data
	.align
	.word	label8 - label7
	.word	label4 - inBss
