//! Setas presas a formas: a ponta fica na borda da forma e a acompanha.
//!
//! O vínculo guarda a forma e para onde, dentro dela, a seta aponta (em fração da caixa).
//! As pontas são recalculadas quando a forma ou a seta muda.

use crate::board::Board;
use crate::error::CoreError;
use crate::geometry::{self, distance_to_segment, inside_polygon};
use crate::model::{Binding, Element, Shape};

/// Espaço entre a ponta da seta e a borda da forma.
const GAP: f64 = 6.0;
/// A seta aponta para dentro da forma, não para um canto: longe disso, um arrasto pequeno
/// da forma já faria a linha passar por fora dela.
const ANCHOR_MARGIN: f64 = 0.15;
/// Diferença de posição que não vale uma mudança nova no arquivo.
const EPSILON: f64 = 1e-6;

/// Contorno das formas em que uma seta pode grudar: caixas, bonecos, imagens e linhas fechadas.
fn outline(el: &Element) -> Option<Vec<[f64; 2]>> {
    match &el.shape {
        Shape::Rectangle { .. } => geometry::fill_polygon(el),
        Shape::Arrow { points, .. } => {
            let (first, last) = (points.first()?, points.last()?);
            let closed =
                points.len() > 3 && (first[0] - last[0]).hypot(first[1] - last[1]) < EPSILON;
            closed.then(|| geometry::fill_polygon(el)).flatten()
        }
        Shape::Figure { .. } | Shape::Image { .. } => {
            let b = geometry::bounds(el)?;
            Some(vec![
                [b.min_x, b.min_y],
                [b.max_x, b.min_y],
                [b.max_x, b.max_y],
                [b.min_x, b.max_y],
            ])
        }
        Shape::Freehand { .. } | Shape::Text { .. } => None,
    }
}

fn edges(polygon: &[[f64; 2]]) -> impl Iterator<Item = ([f64; 2], [f64; 2])> + '_ {
    polygon
        .iter()
        .copied()
        .zip(polygon.iter().copied().cycle().skip(1))
}

/// Para onde a seta aponta, no quadro.
fn anchor(binding: &Binding, el: &Element) -> Option<[f64; 2]> {
    let b = geometry::bounds(el)?;
    Some([
        b.min_x + b.width() * binding.x,
        b.min_y + b.height() * binding.y,
    ])
}

/// Vínculo com `el` apontando para perto de `p`, sempre para dentro do contorno.
fn bind_to(el: &Element, polygon: &[[f64; 2]], p: [f64; 2]) -> Option<Binding> {
    let b = geometry::bounds(el)?;
    let fraction = |v: f64, min: f64, size: f64| {
        if size > 0.0 {
            ((v - min) / size).clamp(ANCHOR_MARGIN, 1.0 - ANCHOR_MARGIN)
        } else {
            0.5
        }
    };
    let mut binding = Binding {
        id: el.id.clone(),
        x: fraction(p[0], b.min_x, b.width()),
        y: fraction(p[1], b.min_y, b.height()),
    };
    // Num losango, os cantos da caixa ficam fora dele: aproxima do centro até entrar.
    for _ in 0..6 {
        let [x, y] = anchor(&binding, el)?;
        if inside_polygon(polygon, x, y) {
            break;
        }
        binding.x = (binding.x + 0.5) / 2.0;
        binding.y = (binding.y + 0.5) / 2.0;
    }
    Some(binding)
}

/// Onde a linha de `from` até `to` encosta no contorno, com a folga. Se `from` já está
/// dentro (formas sobrepostas), não há borda no caminho: fica em `to`.
fn touch_point(polygon: &[[f64; 2]], from: [f64; 2], to: [f64; 2], gap: f64) -> [f64; 2] {
    let (dx, dy) = (to[0] - from[0], to[1] - from[1]);
    let len = dx.hypot(dy);
    if len < EPSILON || inside_polygon(polygon, from[0], from[1]) {
        return to;
    }
    let first = edges(polygon)
        .filter_map(|(a, b)| {
            let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
            let cross = dx * ey - dy * ex;
            if cross.abs() < 1e-12 {
                return None;
            }
            let (ax, ay) = (a[0] - from[0], a[1] - from[1]);
            let t = (ax * ey - ay * ex) / cross;
            let u = (ax * dy - ay * dx) / cross;
            ((0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u)).then_some(t)
        })
        .fold(1.0, f64::min);
    let t = (first - gap / len).max(0.0);
    [from[0] + dx * t, from[1] + dy * t]
}

impl Board {
    fn bind_candidate(
        &self,
        p: [f64; 2],
        tolerance: f64,
        skip: &str,
    ) -> Option<(&Element, Vec<[f64; 2]>)> {
        let area = |e: &Element| geometry::bounds(e).map_or(0.0, |b| b.width() * b.height());
        self.doc
            .visible()
            .rev()
            .filter(|e| e.id != skip)
            .filter_map(|e| outline(e).map(|o| (e, o)))
            .filter(|(_, o)| {
                inside_polygon(o, p[0], p[1])
                    || edges(o).any(|(a, b)| {
                        distance_to_segment(p[0], p[1], a[0], a[1], b[0], b[1]) <= tolerance
                    })
            })
            // Uma dentro da outra: vale a de dentro.
            .min_by(|(a, _), (b, _)| area(a).total_cmp(&area(b)))
    }

    /// Forma em que uma seta com a ponta em `(x, y)` grudaria.
    pub fn bind_target(&self, x: f64, y: f64, tolerance: f64) -> Option<&str> {
        self.bind_candidate([x, y], tolerance, "")
            .map(|(e, _)| e.id.as_str())
    }

    /// Desenha a seta de `from` a `to`. Com `tolerance`, cada ponta que cai numa forma (ou a
    /// essa distância da borda) fica presa a ela; sem, a seta é solta. Uma forma que contém a
    /// outra ponta também não prende: é a moldura em volta, não o alvo.
    pub fn drag_arrow(
        &mut self,
        id: &str,
        from: [f64; 2],
        to: [f64; 2],
        tolerance: Option<f64>,
    ) -> Result<(), CoreError> {
        let find = |p: [f64; 2], other: [f64; 2]| {
            let (el, polygon) = self.bind_candidate(p, tolerance?, id)?;
            if inside_polygon(&polygon, other[0], other[1]) {
                return None;
            }
            bind_to(el, &polygon, p)
        };
        let mut ends = (find(from, to), find(to, from));
        if let (Some(a), Some(b)) = &ends
            && a.id == b.id
        {
            ends = (None, None);
        }
        self.record(id);
        let Shape::Arrow {
            points, start, end, ..
        } = &mut self.element_mut(id)?.shape
        else {
            return Err(CoreError::WrongKind(id.into()));
        };
        *points = vec![from, to];
        (*start, *end) = ends;
        self.touch(id)?;
        self.follow(&[id])
    }

    fn bindings(&self, id: &str) -> [Option<&Binding>; 2] {
        match self.get(id).map(|e| &e.shape) {
            Some(Shape::Arrow { start, end, .. }) => [start.as_ref(), end.as_ref()],
            _ => [None, None],
        }
    }

    /// Formas a que a seta está presa: a do começo, depois a da ponta.
    pub fn arrow_targets(&self, id: &str) -> Vec<String> {
        self.bindings(id)
            .into_iter()
            .flatten()
            .filter(|b| self.get(&b.id).is_some_and(|e| !e.deleted))
            .map(|b| b.id.clone())
            .collect()
    }

    /// A seta foi arrastada sem nenhuma das formas dela: solta.
    pub(crate) fn detach_if_alone(
        &mut self,
        id: &str,
        moving: impl Fn(&str) -> bool,
    ) -> Result<(), CoreError> {
        let bound: Vec<&Binding> = self.bindings(id).into_iter().flatten().collect();
        if bound.is_empty() || bound.iter().any(|b| moving(&b.id)) {
            return Ok(());
        }
        if let Shape::Arrow { start, end, .. } = &mut self.element_mut(id)?.shape {
            (*start, *end) = (None, None);
        }
        Ok(())
    }

    /// Leva para o lugar as pontas das setas em `changed` e das presas a algo em `changed`.
    pub(crate) fn follow<S: AsRef<str>>(&mut self, changed: &[S]) -> Result<(), CoreError> {
        let has = |id: &str| changed.iter().any(|c| c.as_ref() == id);
        let moved: Vec<(String, [f64; 2], [f64; 2])> = self
            .doc
            .visible()
            .filter(|e| {
                let Shape::Arrow { start, end, .. } = &e.shape else {
                    return false;
                };
                let mut bound = start.iter().chain(end).peekable();
                bound.peek().is_some() && (has(&e.id) || bound.any(|b| has(&b.id)))
            })
            .filter_map(|e| self.attached_ends(e).map(|(a, b)| (e.id.clone(), a, b)))
            .collect();
        for (id, a, b) in moved {
            self.record(&id);
            if let Shape::Arrow { points, .. } = &mut self.element_mut(&id)?.shape {
                if let Some(first) = points.first_mut() {
                    *first = a;
                }
                if let Some(last) = points.last_mut() {
                    *last = b;
                }
            }
            self.touch(&id)?;
        }
        Ok(())
    }

    /// Onde as duas pontas da seta deveriam estar, ou `None` se já estão lá.
    fn attached_ends(&self, el: &Element) -> Option<([f64; 2], [f64; 2])> {
        let Shape::Arrow {
            points, start, end, ..
        } = &el.shape
        else {
            return None;
        };
        let (&first, &last) = (points.first()?, points.last()?);
        // Alvo apagado: a ponta fica onde estava, como se fosse solta.
        let target = |b: &Option<Binding>| {
            let b = b.as_ref()?;
            let to = self.get(&b.id).filter(|t| !t.deleted)?;
            Some((anchor(b, to)?, outline(to)?))
        };
        let (from, to) = (target(start), target(end));
        // Cada ponta mira a partir da vizinha: a dobra seguinte ou o alvo da outra ponta.
        let bent = points.len() > 2;
        let aim = |t: &Option<([f64; 2], Vec<[f64; 2]>)>, own: [f64; 2]| {
            t.as_ref().map_or(own, |(anchor, _)| *anchor)
        };
        let (near_first, near_last) = if bent {
            (points[1], points[points.len() - 2])
        } else {
            (aim(&to, last), aim(&from, first))
        };
        let gap = GAP + el.style.stroke_width / 2.0;
        let place = |t: &Option<([f64; 2], Vec<[f64; 2]>)>, near: [f64; 2], own: [f64; 2]| {
            t.as_ref()
                .map_or(own, |(anchor, o)| touch_point(o, near, *anchor, gap))
        };
        let (a, b) = (place(&from, near_first, first), place(&to, near_last, last));
        let far = |p: [f64; 2], q: [f64; 2]| (p[0] - q[0]).hypot(p[1] - q[1]) > EPSILON;
        (far(a, first) || far(b, last)).then_some((a, b))
    }
}
