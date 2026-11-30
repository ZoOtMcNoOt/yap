//! Finite EBML elements. Every child must fit inside its declared parent.
use super::{invalid, PreparationError};
use std::io::Read;

pub(super) struct Element {
    pub id: u32,
    pub size: u64,
}

fn vint(input: &mut impl Read, id: bool) -> Result<(u64, usize), PreparationError> {
    let mut byte = [0; 1];
    input.read_exact(&mut byte).map_err(|_| invalid())?;
    let width = byte[0].leading_zeros() as usize + 1;
    if width > if id { 4 } else { 8 } {
        return Err(invalid());
    }
    let marker = 0x80 >> (width - 1);
    let mut value = u64::from(if id { byte[0] } else { byte[0] ^ marker });
    for _ in 1..width {
        input.read_exact(&mut byte).map_err(|_| invalid())?;
        value = (value << 8) | u64::from(byte[0]);
    }
    // Unknown sizes cannot prove the recording was finalized.
    if !id && value == (1u64 << (7 * width)) - 1 {
        return Err(invalid());
    }
    Ok((value, width))
}

impl Element {
    pub fn read(input: &mut impl Read, remaining: &mut u64) -> Result<Self, PreparationError> {
        let (id, a) = vint(input, true)?;
        let (size, b) = vint(input, false)?;
        *remaining = remaining
            .checked_sub((a + b) as u64 + size)
            .ok_or_else(invalid)?;
        Ok(Self {
            id: id as u32,
            size,
        })
    }

    pub fn body(self, input: &mut impl Read, limit: usize) -> Result<Vec<u8>, PreparationError> {
        if self.size > limit as u64 {
            return Err(invalid());
        }
        let mut data = vec![0; self.size as usize];
        input.read_exact(&mut data).map_err(|_| invalid())?;
        Ok(data)
    }
}

pub(super) fn next<'a>(bytes: &mut &'a [u8]) -> Result<(u32, &'a [u8]), PreparationError> {
    let mut remaining = bytes.len() as u64;
    let element = Element::read(bytes, &mut remaining)?;
    let (body, tail) = bytes.split_at(element.size as usize);
    *bytes = tail;
    Ok((element.id, body))
}

// Control structures contain few fields. Clusters are iterated one block at a time.
pub(super) struct Fields<'a>(Vec<(u32, &'a [u8])>);
impl<'a> Fields<'a> {
    pub fn parse(mut bytes: &'a [u8], allowed: &[u32]) -> Result<Self, PreparationError> {
        let mut fields = Vec::new();
        while !bytes.is_empty() {
            let (id, body) = next(&mut bytes)?;
            if id == 0xec {
                continue;
            } // Void padding has no presentation semantics.
            if fields.len() >= 64 || !allowed.contains(&id) || fields.iter().any(|(k, _)| *k == id)
            {
                return Err(invalid());
            }
            fields.push((id, body));
        }
        Ok(Self(fields))
    }

    pub fn get(&self, id: u32) -> Option<&'a [u8]> {
        self.0.iter().find(|(k, _)| *k == id).map(|(_, v)| *v)
    }

    pub fn require(&self, id: u32) -> Result<&'a [u8], PreparationError> {
        self.get(id).ok_or_else(invalid)
    }
}

pub(super) fn uint(bytes: &[u8]) -> Result<u64, PreparationError> {
    if bytes.is_empty() || bytes.len() > 8 {
        return Err(invalid());
    }
    Ok(bytes.iter().fold(0, |v, b| (v << 8) | u64::from(*b)))
}

pub(super) fn float(bytes: &[u8]) -> Result<f64, PreparationError> {
    match bytes.len() {
        4 => Ok(f32::from_be_bytes(bytes.try_into().unwrap()) as f64),
        8 => Ok(f64::from_be_bytes(bytes.try_into().unwrap())),
        _ => Err(invalid()),
    }
}
