header Zoo

  uses Base

  const
    MAX_ANIMALS = 10

  errors
    ZooFull (count: int)

  type
    Cage = record
             number: int
             animal: ptr to Animal
           endRecord

  functions
    main ()
    -- Counts the legs of every animal in the list.
    countLegs (first: ptr to Animal) returns int

  class Animal
    superclass Object
    fields
      legs: int
      next: ptr to Animal      -- The next one in the list
    methods
      init (n: int) returns ptr to Animal
      at: (place: int) put: (food: char)
      feed ()
  endClass

endHeader
