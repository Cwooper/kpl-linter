! Tokens, and what is wrong with them.
	.text
	.byte	'a'
	.byte	'\''
	.byte	'''
	.byte	''
	.byte	'ab'
	.byte	'\x41'
	.byte	'\x4'
	.byte	'\x'
	.byte	'\q'
	.ascii	"\0\a\b\t\n\v\f\r\"\'\\\x4a"
	.ascii	"\q"
	.ascii	"\x4z"
	.ascii	"\x"
	.ascii	"not closed
	.ascii	"not closed\
	.ascii	"a	tab"
	.ascii	""
	.word	0x
	.word	0xg
	.word	0x12345678
	.word	0x123456789
	.word	0X12
	.word	2147483647
	.word	2147483648
	.word	4294967297
	.word	99999999999
	.word	12ab
	.double	1.5
	.double	-1.5
	.double	+1.5e3
	.double	- 1.5E-3
	.double	1.
	.double	1.e3
	.double	1e
	.double	1.5e+
	.double	1e400
	.double	1e308
	.double	1.7976931348623157e308
	.double	1.7976931348623159e308
	.double	1.5e-400
	.double	0e400
	.double	1e2147483648
	.double	1e4294967297
	.double	--1.5
	.double	1
	.double	99999999999.5
	.word	1.5
	nop	# comment
	nop	; comment
	nop	$ ? @ \ ` { }
	nop	<
	nop	>
#
; foo bar
a.b:	nop
.foo	1
.absolute	1
	.word	.absolute
	.word	a.b
	.word	xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxyz
	.ascii	"yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyzz"
	.word	xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxy
after:	.byte	1
