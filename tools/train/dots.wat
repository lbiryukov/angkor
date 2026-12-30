(module
  (memory (export "m") 1)
  (func (export "dots") (param $q i32) (param $d i32) (param $n i32) (param $o i32)
    (local $a v128) (local $b v128) (local $x v128) (local $y v128) (local $e i32)
    (local.set $a (v128.load (local.get $q)))
    (local.set $b (v128.load offset=16 (local.get $q)))
    (local.set $e (i32.add (local.get $o) (i32.shl (local.get $n) (i32.const 2))))
    (block $done
      (br_if $done (i32.eqz (local.get $n)))
      (loop $l
        (local.set $x (v128.load (local.get $d)))
        (local.set $y (v128.load offset=16 (local.get $d)))
        (local.set $x (i32x4.add
          (i32x4.add
            (i32x4.extadd_pairwise_i16x8_s (i16x8.extmul_low_i8x16_s (local.get $a) (local.get $x)))
            (i32x4.extadd_pairwise_i16x8_s (i16x8.extmul_high_i8x16_s (local.get $a) (local.get $x))))
          (i32x4.add
            (i32x4.extadd_pairwise_i16x8_s (i16x8.extmul_low_i8x16_s (local.get $b) (local.get $y)))
            (i32x4.extadd_pairwise_i16x8_s (i16x8.extmul_high_i8x16_s (local.get $b) (local.get $y))))))
        (local.set $x (i32x4.add (local.get $x) (i8x16.shuffle 8 9 10 11 12 13 14 15 0 1 2 3 4 5 6 7 (local.get $x) (local.get $x))))
        (i32.store (local.get $o) (i32.add (i32x4.extract_lane 0 (local.get $x)) (i32x4.extract_lane 1 (local.get $x))))
        (local.set $d (i32.add (local.get $d) (i32.const 32)))
        (local.set $o (i32.add (local.get $o) (i32.const 4)))
        (br_if $l (i32.lt_u (local.get $o) (local.get $e)))))))
