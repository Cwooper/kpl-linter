! The order in which equates get their values, and the errors in them.
	.text
	nop
earliest =	early + 1
early	=	later + 1
later	=	even + 1
even	=	5
label	=	target - start
start:	nop
	nop
target:	nop
precedence =	1 | 2 ^ 3 & 4 << 1 + 2 * 3
grouped	=	((1 | 2) ^ 3 & 4 << (1 + 2)) * 3
left	=	100 - 10 - 1
signs	=	- - + ~5
tight	=	~1 * 2
string	=	"abcd"
bytes	=	"\xff\xfe\0\x01"
nested	=	(((((7)))))
! The first that can be evaluated wins, without a word about the others.
twice	=	unknownYet
twice	=	2
unknownYet =	3
twice	=	undefined1
! A minus takes a name without a value for 0.
minus	=	-afterwards
afterwards =	9
minusNothing =	-undefined2
! Never resolved.
cycle1	=	cycle2
cycle2	=	cycle1
self	=	self + 1
uses	=	cycle1 + 1
bad1	=	start + target
bad2	=	1 << 32
bad3	=	bad2 + 1
missing	=	undefined3 + undefined4
! Errors in the syntax.
empty	=
extra	=	1 2
open	=	(1 + 2
swallowed =	8
after	=	1 +
short	=	"abc"
start	=	4
