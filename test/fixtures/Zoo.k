code Zoo

  var
    cages: array [MAX_ANIMALS] of Cage

  function main ()
    var
      a: ptr to Animal = alloc Animal
      total: int
      a = a.init (4)
      a at: 1 put: 'x'
      total = countLegs (a) + cages [0].animal.legs
      if total > MAX_ANIMALS
        throw ZooFull (total)
      endIf
    endFunction

  function countLegs (first: ptr to Animal) returns int
    var
      sum: int = 0
      while first
        sum = sum + first.legs
        first = first.next
      endWhile
      return sum
    endFunction

  behavior Animal

    method init (n: int) returns ptr to Animal
        --
        -- Sets the number of legs.
        --
        legs = n
        self.next = null
        return self
      endMethod

    method at: (place: int) put: (food: char)
        legs = legs + place
      endMethod

    method feed ()
        legs = legs + 1
      endMethod

  endBehavior

endCode
