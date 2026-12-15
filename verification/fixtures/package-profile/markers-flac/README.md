# Saved marker recording

A stock Debian desktop imported this synthetic 7.435-second mono FLAC through its native file picker. A loopback test processor published the prescribed speaker turns “First marker.” and “Second marker.” with the second beginning at sample 64,000. The fixture preserves that import’s request, byte-exact capture manifest, published result, speaker sidecar and private PCM chunk. The chunk is gzip-compressed for storage here. [Source generation and qualification](../../../../docs/evidence/speaker-playback/native-flac-source-mapping.md)

The installed History fixture restores these files in a disposable profile. The original location is absent. The test picker first receives a same-length copy with one changed title-tag byte, then a relocated copy of the original. Both files decode to the same 118,961 samples. Only the original matches the saved raw-file digest. The retained chunk contains 15 additional zero samples of upload padding.
