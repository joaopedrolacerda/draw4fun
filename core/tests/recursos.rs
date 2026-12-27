//! Texto na linha, preenchimento e mapa mental, pela API pública do núcleo.

use draw4fun_core::{Board, Shape, Style, geometry, render};

fn style() -> Style {
    Style::default()
}

fn node(b: &mut Board, parent: Option<&str>, after: Option<&str>, text: &str) -> String {
    b.add_mind_node(
        parent,
        after,
        text,
        20.0,
        [100.0, 25.0],
        [0.0, 0.0],
        style(),
    )
    .expect("cria a ideia")
}

fn y(b: &Board, id: &str) -> f64 {
    b.bounds(id).expect("limites").min_y
}

fn x(b: &Board, id: &str) -> f64 {
    b.bounds(id).expect("limites").min_x
}

// --- texto na linha

#[test]
fn rotulo_fica_no_meio_do_comprimento_e_acompanha_a_linha() {
    let mut b = Board::new(1);
    // Trechos de 100 e 300: a metade do comprimento cai no segundo, em (100, 100).
    let id = b.add_polyline(
        vec![[0.0, 0.0], [100.0, 0.0], [100.0, 300.0]],
        true,
        style(),
    );
    b.set_label(&id, "sim", 20.0, 40.0, 25.0).expect("rótulo");
    let r = b.label_bounds(&id).expect("área");
    assert!(((r.min_x + r.max_x) / 2.0 - 100.0).abs() < 1e-9);
    assert!(((r.min_y + r.max_y) / 2.0 - 100.0).abs() < 1e-9);
    b.translate(&id, 10.0, 5.0).expect("move");
    let m = b.label_bounds(&id).expect("área");
    assert!((m.min_x - r.min_x - 10.0).abs() < 1e-9 && (m.min_y - r.min_y - 5.0).abs() < 1e-9);
}

#[test]
fn clicar_no_rotulo_acerta_a_linha() {
    let mut b = Board::new(1);
    let id = b.add_arrow(vec![[0.0, 0.0], [0.0, 200.0]], style());
    assert_eq!(b.hit_test(30.0, 100.0, 2.0), None);
    b.set_label(&id, "um texto largo", 20.0, 100.0, 25.0)
        .expect("rótulo");
    assert_eq!(b.hit_test(30.0, 100.0, 2.0), Some(id.as_str()));
}

#[test]
fn rotulo_vazio_some_e_desfazer_traz_de_volta() {
    let mut b = Board::new(1);
    let id = b.add_arrow(vec![[0.0, 0.0], [200.0, 0.0]], style());
    b.set_label(&id, "sim", 20.0, 40.0, 25.0).expect("rótulo");
    b.end_step();
    b.set_label(&id, "", 20.0, 0.0, 0.0).expect("tira");
    b.end_step();
    assert!(b.label_bounds(&id).is_none());
    assert!(!b.to_json().expect("json").contains("label"));
    b.undo();
    assert!(
        matches!(&b.get(&id).expect("linha").shape, Shape::Arrow { label: Some(l), .. } if l.text == "sim")
    );
}

#[test]
fn so_linha_tem_rotulo() {
    let mut b = Board::new(1);
    let id = b.add_rectangle(0.0, 0.0, 10.0, 10.0, style());
    assert!(b.set_label(&id, "x", 20.0, 1.0, 1.0).is_err());
}

// --- preenchimento

#[test]
fn preencher_faz_o_miolo_responder_ao_clique() {
    let mut b = Board::new(1);
    let r = b.add_rectangle(0.0, 0.0, 100.0, 100.0, style());
    let t = b.add_polyline(
        vec![[200.0, 0.0], [300.0, 0.0], [250.0, 100.0], [200.0, 0.0]],
        false,
        style(),
    );
    assert_eq!(b.hit_test(50.0, 50.0, 2.0), None);
    assert!(b.set_fill(&r, Some("#ffcc00")).expect("preenche"));
    assert!(b.set_fill(&t, Some("#ffcc00")).expect("preenche"));
    assert_eq!(b.hit_test(50.0, 50.0, 2.0), Some(r.as_str()));
    assert_eq!(b.hit_test(250.0, 40.0, 2.0), Some(t.as_str()));
    // Dentro da caixa do triângulo, mas fora dele.
    assert_eq!(b.hit_test(205.0, 90.0, 2.0), None);
    assert!(!b.set_fill(&r, Some("#ffcc00")).expect("igual"));
}

#[test]
fn preenchimento_so_em_forma_que_tem_miolo() {
    let mut b = Board::new(1);
    let seta = b.add_arrow(vec![[0.0, 0.0], [10.0, 0.0]], style());
    let boneco = b.add_figure(0.0, 0.0, 10.0, 10.0, style());
    assert!(!b.set_fill(&seta, Some("#fff")).expect("ignora"));
    assert!(!b.set_fill(&boneco, Some("#fff")).expect("ignora"));
}

#[test]
fn caminho_do_preenchimento_fecha_a_forma() {
    let mut b = Board::new(1);
    let r = b.add_rectangle(0.0, 0.0, 10.0, 20.0, style());
    assert!(render::fill(b.get(&r).expect("ret")).is_none());
    b.set_fill(&r, Some("#fff")).expect("preenche");
    let path = render::fill(b.get(&r).expect("ret")).expect("caminho");
    assert_eq!(path.commands.last(), Some(&draw4fun_core::PathCmd::Close));
    b.set_fill(&r, None).expect("tira");
    assert!(!b.to_json().expect("json").contains("fillColor"));
}

// --- mapa mental

#[test]
fn ramos_ficam_a_direita_sem_se_sobrepor_e_centrados_na_ideia() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let kids: Vec<String> = (0..3)
        .map(|i| node(&mut b, Some(&root), None, &format!("{i}")))
        .collect();
    let netos: Vec<String> = (0..3)
        .map(|_| node(&mut b, Some(&kids[1]), None, "neto"))
        .collect();
    assert!(x(&b, &kids[0]) > b.bounds(&root).expect("raiz").max_x);
    assert!(x(&b, &netos[0]) > b.bounds(&kids[1]).expect("ramo").max_x);
    for w in kids.windows(2).chain(netos.windows(2)) {
        assert!(y(&b, &w[1]) >= y(&b, &w[0]) + 25.0, "sobrepôs");
    }
    assert!((y(&b, &kids[1]) - y(&b, &root)).abs() < 1e-9);
    assert_eq!((x(&b, &root), y(&b, &root)), (0.0, 0.0));
}

#[test]
fn irmao_entra_logo_depois_do_escolhido() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let c = node(&mut b, Some(&root), None, "c");
    let meio = node(&mut b, Some(&root), Some(&a), "b");
    assert!(y(&b, &a) < y(&b, &meio) && y(&b, &meio) < y(&b, &c));
}

#[test]
fn texto_maior_empurra_os_ramos() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let before = x(&b, &a);
    b.set_text(&root, "raiz bem comprida", 300.0, 25.0)
        .expect("texto");
    assert!((x(&b, &a) - before - 200.0).abs() < 1e-9);
}

#[test]
fn arrastar_leva_os_ramos_e_o_lugar_escolhido_fica() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let neto = node(&mut b, Some(&a), None, "neto");
    let (ax, nx, ny) = (x(&b, &a), x(&b, &neto), y(&b, &neto));
    // Com a ideia e o ramo dela selecionados, ninguém anda duas vezes.
    b.translate_many(&[a.clone(), neto.clone()], 50.0, 70.0)
        .expect("move");
    assert_eq!(
        (x(&b, &a), x(&b, &neto), y(&b, &neto)),
        (ax + 50.0, nx + 50.0, ny + 70.0)
    );
    // Uma edição que rearruma o mapa não desfaz o arrasto.
    b.set_text(&neto, "outro", 120.0, 25.0).expect("texto");
    assert!((x(&b, &a) - ax - 50.0).abs() < 1e-9 && (y(&b, &neto) - ny - 70.0).abs() < 1e-9);
}

#[test]
fn apagar_leva_os_ramos_e_desfazer_devolve_tudo_num_passo() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let c = node(&mut b, Some(&root), None, "c");
    node(&mut b, Some(&a), None, "neto");
    b.end_step();
    let antes = y(&b, &c);
    b.delete(&a).expect("apaga");
    b.end_step();
    assert_eq!(b.visible_ids().len(), 2);
    assert!(
        (y(&b, &c) - y(&b, &root)).abs() < 1e-9,
        "o irmão se rearruma"
    );
    b.undo();
    assert_eq!(b.visible_ids().len(), 4);
    assert_eq!(y(&b, &c), antes);
}

#[test]
fn copiar_uma_ideia_leva_os_ramos_ligados_a_copia() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    node(&mut b, Some(&a), None, "neto");
    let ids = b.duplicate(std::slice::from_ref(&a)).expect("duplica");
    assert_eq!(ids.len(), 2);
    assert_eq!(b.mind_parent(&ids[0]), None);
    assert_eq!(b.mind_parent(&ids[1]), Some(ids[0].as_str()));
}

#[test]
fn ligacao_so_existe_com_o_pai_visivel_e_a_raiz_tem_moldura() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let solto = b.add_text(0.0, 0.0, "comum", 20.0, 10.0, 10.0, style());
    assert!(b.mind_path(&root).is_some() && b.mind_path(&a).is_some());
    assert!(b.mind_path(&solto).is_none());
}

#[test]
fn arquivo_com_ciclo_nao_trava() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    let a = node(&mut b, Some(&root), None, "a");
    let json = b.to_json().expect("json").replacen(
        "\"mind\":{",
        &format!("\"mind\":{{\"parent\":\"{a}\","),
        1,
    );
    let mut b = Board::from_json(&json, 2).expect("lê");
    b.set_text(&a, "b", 50.0, 25.0).expect("texto");
    b.translate(&root, 1.0, 1.0).expect("move");
    b.delete(&a).expect("apaga");
}

#[test]
fn campos_novos_vao_e_voltam_pelo_json_na_mesma_versao() {
    let mut b = Board::new(1);
    let root = node(&mut b, None, None, "raiz");
    node(&mut b, Some(&root), None, "a");
    let s = b.add_arrow(vec![[0.0, 0.0], [9.0, 0.0]], style());
    b.set_label(&s, "oi", 20.0, 10.0, 25.0).expect("rótulo");
    let json = b.to_json().expect("json");
    assert!(json.contains("\"schemaVersion\":1"));
    let back = Board::from_json(&json, 2).expect("lê");
    assert_eq!(back.document(), b.document());
    assert!(geometry::bounds(back.get(&s).expect("linha")).is_some());
}
