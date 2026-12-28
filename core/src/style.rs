//! Aparência dos elementos já desenhados: traço, cantos, opacidade e camadas.

use std::collections::HashSet;

use crate::board::Board;
use crate::error::CoreError;
use crate::model::{Dash, Element, Shape, Style};

/// O que dá para mudar na aparência de um elemento.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum StyleChange {
    Width(f64),
    /// Quanto o traço treme.
    Roughness(f64),
    Dash(Dash),
    /// Cantos arredondados.
    Rounded(bool),
    /// De 0 (invisível) a 1.
    Opacity(f64),
    /// Ponta de seta no fim da linha.
    Head(bool),
}

impl StyleChange {
    /// A mudança faz sentido neste tipo de elemento.
    pub fn fits(self, el: &Element) -> bool {
        match self {
            StyleChange::Opacity(_) => true,
            StyleChange::Rounded(_) => matches!(el.shape, Shape::Rectangle { .. }),
            StyleChange::Head(_) => matches!(el.shape, Shape::Arrow { .. }),
            StyleChange::Width(_) => match el.shape {
                Shape::Text { .. } => el.mind.is_some(),
                Shape::Image { .. } => false,
                _ => true,
            },
            StyleChange::Roughness(_) | StyleChange::Dash(_) => matches!(
                el.shape,
                Shape::Rectangle { .. } | Shape::Arrow { .. } | Shape::Figure { .. }
            ),
        }
    }

    fn apply(self, el: &mut Element) {
        match self {
            StyleChange::Width(v) => el.style.stroke_width = v.clamp(0.5, 40.0),
            StyleChange::Roughness(v) => el.style.roughness = v.clamp(0.0, 4.0),
            StyleChange::Dash(v) => el.style.dash = v,
            StyleChange::Rounded(v) => el.style.rounded = v,
            StyleChange::Opacity(v) => el.style.opacity = v.clamp(0.0, 1.0),
            StyleChange::Head(v) => {
                if let Shape::Arrow { head, .. } = &mut el.shape {
                    *head = v;
                }
            }
        }
    }
}

/// Para onde levar os elementos na pilha de desenho.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layer {
    Back,
    Backward,
    Forward,
    Front,
}

/// Traço e espaço, em unidades do mundo; vazio para a linha contínua. As pontas do traço são
/// redondas, então um traço quase sem comprimento vira um ponto.
pub fn dash_pattern(style: &Style) -> Vec<f64> {
    let w = style.stroke_width;
    match style.dash {
        Dash::Solid => Vec::new(),
        Dash::Dashed => vec![8.0 + w, 7.0 + 2.0 * w],
        Dash::Dotted => vec![0.1, 4.0 + 2.0 * w],
    }
}

impl Board {
    /// Muda a aparência. Devolve `false`, sem gerar versão nova, se nada mudou ou não se aplica.
    pub fn restyle(&mut self, id: &str, change: StyleChange) -> Result<bool, CoreError> {
        let before = self.get(id).ok_or_else(|| CoreError::NotFound(id.into()))?;
        if !change.fits(before) {
            return Ok(false);
        }
        let mut after = before.clone();
        change.apply(&mut after);
        if &after == before {
            return Ok(false);
        }
        self.record(id);
        *self.element_mut(id)? = after;
        self.touch(id)?;
        Ok(true)
    }

    /// Muda os elementos de camada, mantendo a ordem entre eles. `false` se já estavam lá.
    pub fn reorder(&mut self, ids: &[String], to: Layer) -> Result<bool, CoreError> {
        let chosen: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let before: Vec<(String, f64)> = self.doc.visible().map(|e| (e.id.clone(), e.z)).collect();
        let is_chosen = |item: &(String, f64)| chosen.contains(item.0.as_str());
        let mut after = before.clone();
        match to {
            Layer::Front => after.sort_by_key(|i| is_chosen(i)),
            Layer::Back => after.sort_by_key(|i| !is_chosen(i)),
            Layer::Forward => {
                for i in (1..after.len()).rev() {
                    if is_chosen(&after[i - 1]) && !is_chosen(&after[i]) {
                        after.swap(i - 1, i);
                    }
                }
            }
            Layer::Backward => {
                for i in 1..after.len() {
                    if is_chosen(&after[i]) && !is_chosen(&after[i - 1]) {
                        after.swap(i - 1, i);
                    }
                }
            }
        }
        if after == before {
            return Ok(false);
        }

        // Só os escolhidos ganham `z` novo, a não ser que os vizinhos estejam empatados: aí os
        // de cima sobem também. `last` é o `z` do anterior e se ele acabou de ser trocado.
        let mut last: Option<(f64, bool)> = None;
        for (i, item) in after.iter().enumerate() {
            let old = item.1;
            let next = after[i + 1..].iter().find(|n| !is_chosen(n)).map(|n| n.1);
            let z = if is_chosen(item) {
                match (last, next) {
                    (None, None) => old,
                    (None, Some(n)) => n - 1.0,
                    (Some((l, _)), Some(n)) if l < (l + n) / 2.0 && (l + n) / 2.0 < n => {
                        (l + n) / 2.0
                    }
                    (Some((l, _)), _) => l + 1.0,
                }
            } else {
                match last {
                    Some((l, true)) if old <= l => l + 1.0,
                    Some((l, false)) if old < l => l,
                    _ => old,
                }
            };
            let moved = is_chosen(item) || z != old;
            if z != old {
                self.record(&item.0);
                self.element_mut(&item.0)?.z = z;
                self.touch(&item.0)?;
            }
            last = Some((z, moved));
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Document, Point};

    fn board(n: usize) -> (Board, Vec<String>) {
        let mut b = Board::new(7);
        let ids = (0..n)
            .map(|i| b.add_rectangle(i as f64 * 10.0, 0.0, 50.0, 50.0, Style::default()))
            .collect();
        b.end_step();
        (b, ids)
    }
    fn order(b: &Board, ids: &[String]) -> Vec<usize> {
        b.visible_ids()
            .iter()
            .filter_map(|v| ids.iter().position(|i| i == v))
            .collect()
    }

    #[test]
    fn camadas_vao_e_voltam_com_o_desfazer() {
        for (to, expected) in [
            (Layer::Front, [0, 2, 3, 1]),
            (Layer::Forward, [0, 2, 1, 3]),
            (Layer::Backward, [1, 0, 2, 3]),
            (Layer::Back, [1, 0, 2, 3]),
        ] {
            let (mut b, ids) = board(4);
            assert!(b.reorder(&ids[1..2], to).expect("existe"));
            assert_eq!(order(&b, &ids), expected, "{to:?}");
            b.end_step();
            assert!(b.undo());
            assert_eq!(order(&b, &ids), [0, 1, 2, 3], "{to:?} desfeito");
            assert!(b.redo());
            assert_eq!(order(&b, &ids), expected, "{to:?} refeito");
        }
    }

    #[test]
    fn varios_seguidos_mantem_a_ordem_entre_si() {
        let (mut b, ids) = board(5);
        let pair = [ids[1].clone(), ids[3].clone()];
        b.reorder(&pair, Layer::Front).expect("existe");
        assert_eq!(order(&b, &ids), [0, 2, 4, 1, 3]);
        assert!(!b.reorder(&pair, Layer::Front).expect("existe"));
        for _ in 0..80 {
            b.reorder(&ids[0..1], Layer::Forward).expect("existe");
            b.reorder(&ids[0..1], Layer::Backward).expect("existe");
        }
        assert_eq!(order(&b, &ids), [0, 2, 4, 1, 3]);
        b.reorder(&pair, Layer::Back).expect("existe");
        assert_eq!(order(&b, &ids), [1, 3, 0, 2, 4]);
    }

    #[test]
    fn elemento_novo_e_copia_entram_na_frente_de_tudo() {
        let (mut b, ids) = board(2);
        b.reorder(&ids[0..1], Layer::Front).expect("existe");
        let new = b.add_rectangle(0.0, 0.0, 5.0, 5.0, Style::default());
        assert_eq!(b.visible_ids().last(), Some(&new));
        let copy = b.duplicate(&ids[1..2]).expect("copia");
        assert_eq!(b.visible_ids().last(), copy.last());
    }

    #[test]
    fn a_camada_vai_no_arquivo_e_passa_no_merge() {
        let (mut b, ids) = board(3);
        let old = Document::from_json(&b.to_json().expect("json")).expect("lê");
        b.reorder(&ids[0..1], Layer::Front).expect("existe");
        let json = b.to_json().expect("json");
        let mut other = Board::from_document(old, 9);
        other.merge_remote(&Document::from_json(&json).expect("lê"));
        assert_eq!(order(&other, &ids), [1, 2, 0]);
    }

    #[test]
    fn aparencia_so_muda_onde_faz_sentido() {
        let mut b = Board::new(1);
        let rect = b.add_rectangle(0.0, 0.0, 50.0, 50.0, Style::default());
        let line = b.add_arrow(vec![[0.0, 0.0], [9.0, 9.0]], Style::default());
        let pen = b.add_freehand(Point::new(0.0, 0.0), Style::default());
        let mut set = |id: &str, c| b.restyle(id, c).expect("existe");
        assert!(set(&rect, StyleChange::Rounded(true)));
        assert!(!set(&rect, StyleChange::Rounded(true)));
        assert!(!set(&line, StyleChange::Rounded(true)));
        assert!(set(&line, StyleChange::Head(false)));
        assert!(set(&line, StyleChange::Dash(Dash::Dotted)));
        assert!(!set(&pen, StyleChange::Dash(Dash::Dashed)));
        assert!(set(&pen, StyleChange::Width(4.0)));
        assert!(!set(&pen, StyleChange::Opacity(7.0)));
        assert!(set(&pen, StyleChange::Opacity(0.4)));
    }

    #[test]
    fn estilo_padrao_nao_escreve_os_campos_novos() {
        let (b, _) = board(1);
        let json = b.to_json().expect("json");
        for field in ["dash", "rounded", "opacity", "\"z\""] {
            assert!(!json.contains(field), "{field}");
        }
    }
}
