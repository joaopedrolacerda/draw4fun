//! Mapa mental: ideias (textos) ligadas a uma ideia mãe, que se arrumam sozinhas.
//!
//! O arquivo guarda só quem é a mãe e a ordem entre irmãs. A linha entre as duas não é um
//! elemento: sai da posição delas na hora de desenhar, então nunca fica solta.

use std::collections::{HashMap, HashSet};

use crate::board::Board;
use crate::error::CoreError;
use crate::geometry::{self, Bounds};
use crate::model::{Element, Mind, Style};
use crate::render::{PathCmd, mind_frame, mind_link};

/// Espaço para a direita entre uma ideia e os ramos dela.
const GAP_X: f64 = 70.0;
/// Espaço vertical entre ramos vizinhos.
const GAP_Y: f64 = 22.0;
/// Diferença de posição que não vale uma mudança nova no arquivo.
const EPSILON: f64 = 1e-6;

/// O que a arrumação precisa saber de cada ideia.
struct Node {
    bounds: Bounds,
    dx: f64,
    dy: f64,
}

struct Tree {
    nodes: HashMap<String, Node>,
    children: HashMap<String, Vec<String>>,
}

impl Tree {
    /// A árvore a partir de `root`. Cada ideia entra uma vez só: um arquivo com ciclo não trava.
    fn from_root(board: &Board, root: &str) -> Tree {
        let mut by_parent: HashMap<&str, Vec<(&Element, &Mind)>> = HashMap::new();
        for el in board.doc.visible() {
            if let Some(mind) = &el.mind
                && let Some(parent) = &mind.parent
            {
                by_parent
                    .entry(parent.as_str())
                    .or_default()
                    .push((el, mind));
            }
        }
        for list in by_parent.values_mut() {
            list.sort_by(|a, b| a.1.order.total_cmp(&b.1.order).then(a.0.id.cmp(&b.0.id)));
        }
        let mut tree = Tree {
            nodes: HashMap::new(),
            children: HashMap::new(),
        };
        let mut seen: HashSet<&str> = HashSet::from([root]);
        let mut stack = vec![root];
        while let Some(id) = stack.pop() {
            let Some(el) = board.get(id) else { continue };
            let Some(bounds) = geometry::bounds(el) else {
                continue;
            };
            let (dx, dy) = el.mind.as_ref().map_or((0.0, 0.0), |m| (m.dx, m.dy));
            tree.nodes.insert(id.to_owned(), Node { bounds, dx, dy });
            let mut ids = Vec::new();
            for (child, _) in by_parent.get(id).into_iter().flatten() {
                if seen.insert(child.id.as_str()) {
                    stack.push(child.id.as_str());
                    ids.push(child.id.clone());
                }
            }
            tree.children.insert(id.to_owned(), ids);
        }
        tree
    }

    fn kids(&self, id: &str) -> &[String] {
        self.children.get(id).map_or(&[], Vec::as_slice)
    }

    /// Altura que a ideia ocupa com todos os ramos dela.
    fn height(&self, id: &str) -> f64 {
        let own = self.nodes.get(id).map_or(0.0, |n| n.bounds.height());
        own.max(self.kids_height(id))
    }

    fn kids_height(&self, id: &str) -> f64 {
        let kids = self.kids(id);
        let gaps = GAP_Y * kids.len().saturating_sub(1) as f64;
        kids.iter().map(|k| self.height(k)).sum::<f64>() + gaps
    }

    /// Põe em `out` o canto de cada ramo de `id`, que está em `at`.
    fn place(&self, id: &str, at: (f64, f64), out: &mut Vec<(String, f64, f64)>) {
        let Some(node) = self.nodes.get(id) else {
            return;
        };
        let x = at.0 + node.bounds.width() + GAP_X;
        let mut top = at.1 + node.bounds.height() / 2.0 - self.kids_height(id) / 2.0;
        for kid in self.kids(id) {
            let Some(k) = self.nodes.get(kid) else {
                continue;
            };
            let room = self.height(kid);
            let y = top + (room - k.bounds.height()) / 2.0;
            let pos = (x + k.dx, y + k.dy);
            out.push((kid.clone(), pos.0, pos.1));
            self.place(kid, pos, out);
            top += room + GAP_Y;
        }
    }
}

impl Board {
    /// Cria uma ideia: a central (sem `parent`, em `at`) ou um ramo de `parent`, no fim ou
    /// logo depois da irmã `after`. `size` é a medida do texto feita pela plataforma.
    #[allow(clippy::too_many_arguments)]
    pub fn add_mind_node(
        &mut self,
        parent: Option<&str>,
        after: Option<&str>,
        text: &str,
        font_size: f64,
        size: [f64; 2],
        at: [f64; 2],
        style: Style,
    ) -> Result<String, CoreError> {
        let order = match parent {
            Some(p) => {
                let el = self.get(p).ok_or_else(|| CoreError::NotFound(p.into()))?;
                if el.mind.is_none() || el.deleted {
                    return Err(CoreError::WrongKind(p.into()));
                }
                self.next_order(p, after)
            }
            None => 0.0,
        };
        let id = self.add_text(at[0], at[1], text, font_size, size[0], size[1], style);
        self.element_mut(&id)?.mind = Some(Mind {
            parent: parent.map(str::to_owned),
            order,
            dx: 0.0,
            dy: 0.0,
        });
        self.arrange(&id)?;
        Ok(id)
    }

    fn next_order(&self, parent: &str, after: Option<&str>) -> f64 {
        let orders = || {
            self.doc
                .visible()
                .filter_map(|e| e.mind.as_ref())
                .filter(|m| m.parent.as_deref() == Some(parent))
                .map(|m| m.order)
        };
        let last = orders().fold(0.0, f64::max);
        let Some(prev) = after
            .and_then(|a| self.get(a))
            .and_then(|e| e.mind.as_ref())
            .map(|m| m.order)
        else {
            return last + 1.0;
        };
        let next = orders().filter(|o| *o > prev).fold(f64::INFINITY, f64::min);
        if next.is_finite() {
            (prev + next) / 2.0
        } else {
            prev + 1.0
        }
    }

    pub fn is_mind(&self, id: &str) -> bool {
        self.get(id).is_some_and(|e| e.mind.is_some())
    }

    /// A ideia mãe, se ainda está no quadro (pode ter sido apagada em outro aparelho).
    pub fn mind_parent(&self, id: &str) -> Option<&str> {
        let parent = self.get(id)?.mind.as_ref()?.parent.as_deref()?;
        let el = self.get(parent)?;
        (!el.deleted && el.mind.is_some()).then_some(el.id.as_str())
    }

    pub fn mind_has_children(&self, id: &str) -> bool {
        self.with_branches(std::slice::from_ref(&id)).len() > 1
    }

    /// Moldura da ideia central, ou a linha que vem da mãe. Depende da posição da mãe: não
    /// guarde em cache pela versão da ideia.
    pub fn mind_path(&self, id: &str) -> Option<Vec<PathCmd>> {
        let el = self.get(id)?;
        let mind = el.mind.as_ref()?;
        let own = geometry::bounds(el)?;
        if mind.parent.is_none() {
            return Some(mind_frame(el.seed, own, el.style.roughness));
        }
        let parent = self.get(self.mind_parent(id)?)?;
        let central = parent.mind.as_ref().is_some_and(|m| m.parent.is_none());
        Some(mind_link(geometry::bounds(parent)?, central, own))
    }

    /// `ids` mais todos os ramos deles, cada um uma vez só.
    pub(crate) fn with_branches<S: AsRef<str>>(&self, ids: &[S]) -> Vec<String> {
        let mut out: Vec<String> = Vec::with_capacity(ids.len());
        let mut seen: HashSet<String> = HashSet::new();
        for id in ids {
            if seen.insert(id.as_ref().to_owned()) {
                out.push(id.as_ref().to_owned());
            }
        }
        if !out.iter().any(|id| self.is_mind(id)) {
            return out;
        }
        let mut i = 0;
        while i < out.len() {
            for el in self.doc.visible() {
                let parent = el.mind.as_ref().and_then(|m| m.parent.as_deref());
                if parent == Some(out[i].as_str()) && seen.insert(el.id.clone()) {
                    out.push(el.id.clone());
                }
            }
            i += 1;
        }
        out
    }

    /// Rearruma o mapa a que `id` pertence. A ideia central não sai do lugar.
    pub(crate) fn arrange(&mut self, id: &str) -> Result<(), CoreError> {
        if !self.is_mind(id) {
            return Ok(());
        }
        let mut root = id;
        let mut seen = HashSet::from([root]);
        while let Some(parent) = self.mind_parent(root) {
            if !seen.insert(parent) {
                break;
            }
            root = parent;
        }
        let tree = Tree::from_root(self, root);
        let Some(at) = tree
            .nodes
            .get(root)
            .map(|n| (n.bounds.min_x, n.bounds.min_y))
        else {
            return Ok(());
        };
        let mut places = Vec::new();
        tree.place(root, at, &mut places);
        for (id, x, y) in places {
            let Some(b) = self.bounds(&id) else { continue };
            let (dx, dy) = (x - b.min_x, y - b.min_y);
            if dx.abs() < EPSILON && dy.abs() < EPSILON {
                continue;
            }
            self.record(&id);
            self.element_mut(&id)?.shape.translate(dx, dy);
            self.touch(&id)?;
        }
        Ok(())
    }

    /// Desloca vários elementos; as ideias levam os ramos junto, sem ninguém andar duas
    /// vezes. A ideia arrastada para longe da mãe guarda o quanto saiu do lugar automático.
    pub fn translate_many(&mut self, ids: &[String], dx: f64, dy: f64) -> Result<(), CoreError> {
        let all = self.with_branches(ids);
        let moving: HashSet<&str> = all.iter().map(String::as_str).collect();
        for id in &all {
            let detached = self.mind_parent(id).is_some_and(|p| !moving.contains(p));
            self.record(id);
            self.detach_if_alone(id, |other| moving.contains(other))?;
            let el = self.element_mut(id)?;
            el.shape.translate(dx, dy);
            if detached && let Some(mind) = &mut el.mind {
                mind.dx += dx;
                mind.dy += dy;
            }
            self.touch(id)?;
        }
        self.follow(&all)
    }
}
