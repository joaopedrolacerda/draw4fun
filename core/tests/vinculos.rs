//! Setas presas a formas, pela API pública do núcleo.

use draw4fun_core::{Board, Shape, Style};

fn rect(b: &mut Board, x: f64, y: f64) -> String {
    b.add_rectangle(x, y, 100.0, 100.0, Style::default())
}

fn arrow(b: &mut Board, from: [f64; 2], to: [f64; 2]) -> String {
    let id = b.add_arrow(vec![from, from], Style::default());
    b.drag_arrow(&id, from, to, Some(10.0)).expect("desenha");
    id
}

fn ends(b: &Board, id: &str) -> ([f64; 2], [f64; 2]) {
    match &b.get(id).expect("seta").shape {
        Shape::Arrow { points, .. } => (points[0], points[points.len() - 1]),
        _ => panic!("não é seta"),
    }
}

/// Dois quadrados lado a lado, ligados pelo meio.
fn linked(b: &mut Board) -> (String, String, String) {
    let (a, c) = (rect(b, 0.0, 0.0), rect(b, 300.0, 0.0));
    let s = arrow(b, [50.0, 50.0], [350.0, 50.0]);
    b.end_step();
    (a, c, s)
}

#[test]
fn as_pontas_grudam_na_borda_e_nao_entram_na_forma() {
    let mut b = Board::new(1);
    let (a, c, s) = linked(&mut b);
    assert_eq!(b.arrow_targets(&s), vec![a, c]);
    let (p, q) = ends(&b, &s);
    assert!(
        p[0] > 100.0 && p[0] < 112.0 && (p[1] - 50.0).abs() < 1e-9,
        "{p:?}"
    );
    assert!(
        q[0] < 300.0 && q[0] > 288.0 && (q[1] - 50.0).abs() < 1e-9,
        "{q:?}"
    );
}

#[test]
fn solta_perto_da_borda_gruda_e_longe_nao() {
    let mut b = Board::new(1);
    let r = rect(&mut b, 300.0, 0.0);
    let perto = arrow(&mut b, [0.0, 50.0], [293.0, 50.0]);
    assert_eq!(b.arrow_targets(&perto), vec![r]);
    let longe = arrow(&mut b, [0.0, 50.0], [280.0, 50.0]);
    assert!(b.arrow_targets(&longe).is_empty());
    assert_eq!(ends(&b, &longe), ([0.0, 50.0], [280.0, 50.0]));
}

#[test]
fn sem_folga_nao_vincula() {
    let mut b = Board::new(1);
    rect(&mut b, 300.0, 0.0);
    let id = b.add_arrow(vec![[0.0, 50.0], [0.0, 50.0]], Style::default());
    b.drag_arrow(&id, [0.0, 50.0], [350.0, 50.0], None)
        .expect("desenha");
    assert!(b.arrow_targets(&id).is_empty());
    assert_eq!(ends(&b, &id).1, [350.0, 50.0]);
}

#[test]
fn mover_e_redimensionar_a_forma_leva_a_ponta() {
    let mut b = Board::new(1);
    let (_, c, s) = linked(&mut b);
    b.translate(&c, 0.0, 400.0).expect("move");
    let (p, q) = ends(&b, &s);
    assert!(p[1] > 100.0, "sai por baixo do primeiro: {p:?}");
    assert!(
        q[1] < 400.0 && q[1] > 388.0,
        "chega por cima do segundo: {q:?}"
    );
    b.set_frame(&c, 600.0, 0.0, 100.0, 100.0).expect("caixa");
    assert!((ends(&b, &s).1[0] - 594.0).abs() < 7.0);
    // Mover os dois juntos desloca a seta inteira por igual, com ela selecionada ou não.
    let antes = ends(&b, &s);
    let todos = b.visible_ids();
    b.translate_many(&todos, 10.0, 20.0).expect("move");
    let depois = ends(&b, &s);
    assert!(
        (depois.0[0] - antes.0[0] - 10.0).abs() < 1e-6
            && (depois.1[1] - antes.1[1] - 20.0).abs() < 1e-6
    );
}

#[test]
fn desfazer_devolve_forma_e_seta_num_passo() {
    let mut b = Board::new(1);
    let (_, c, s) = linked(&mut b);
    let antes = ends(&b, &s);
    b.translate(&c, 0.0, 400.0).expect("move");
    b.end_step();
    b.undo();
    assert_eq!(ends(&b, &s), antes);
    b.translate(&c, 0.0, 50.0).expect("move");
    assert_ne!(ends(&b, &s), antes, "continua vinculada");
}

#[test]
fn arrastar_so_a_seta_solta_o_vinculo() {
    let mut b = Board::new(1);
    let (a, _, s) = linked(&mut b);
    b.translate(&s, 0.0, 200.0).expect("move");
    assert!(b.arrow_targets(&s).is_empty());
    let antes = ends(&b, &s);
    b.translate(&a, 5.0, 5.0).expect("move");
    assert_eq!(ends(&b, &s), antes);
}

#[test]
fn seta_desenhada_dentro_de_uma_moldura_nao_gruda_nela() {
    let mut b = Board::new(1);
    b.add_rectangle(-500.0, -500.0, 2000.0, 2000.0, Style::default());
    let dentro = rect(&mut b, 300.0, 0.0);
    let solta = arrow(&mut b, [0.0, 0.0], [100.0, 200.0]);
    assert!(b.arrow_targets(&solta).is_empty());
    let s = arrow(&mut b, [0.0, 50.0], [350.0, 50.0]);
    assert_eq!(b.arrow_targets(&s), vec![dentro]);
    assert_eq!(ends(&b, &s).0, [0.0, 50.0]);
}

#[test]
fn apagar_a_forma_deixa_a_seta_onde_estava() {
    let mut b = Board::new(1);
    let (a, c, s) = linked(&mut b);
    let antes = ends(&b, &s);
    b.delete(&c).expect("apaga");
    assert_eq!(ends(&b, &s), antes);
    assert_eq!(b.arrow_targets(&s), vec![a.clone()]);
    b.translate(&a, 0.0, 10.0).expect("move");
    assert_eq!(ends(&b, &s).1, antes.1);
}

#[test]
fn copia_liga_nas_copias_e_nao_nos_originais() {
    let mut b = Board::new(1);
    let (a, c, s) = linked(&mut b);
    let ids = b.duplicate(&[a, c, s.clone()]).expect("duplica");
    assert_eq!(b.arrow_targets(&ids[2]), ids[..2].to_vec());
    let so_seta = b.duplicate(&[s]).expect("duplica");
    assert!(b.arrow_targets(&so_seta[0]).is_empty());
}

#[test]
fn gruda_em_losango_e_boneco_mas_nao_em_linha_aberta() {
    let mut b = Board::new(1);
    let losango = b.add_polyline(
        vec![
            [350.0, 0.0],
            [400.0, 50.0],
            [350.0, 100.0],
            [300.0, 50.0],
            [350.0, 0.0],
        ],
        false,
        Style::default(),
    );
    let s = arrow(&mut b, [0.0, 50.0], [350.0, 50.0]);
    assert_eq!(b.arrow_targets(&s), vec![losango]);
    b.add_polyline(
        vec![[600.0, 0.0], [700.0, 0.0], [700.0, 100.0]],
        false,
        Style::default(),
    );
    assert_eq!(b.bind_target(690.0, 10.0, 2.0), None);
    let boneco = b.add_figure(900.0, 0.0, 40.0, 80.0, Style::default());
    assert_eq!(b.bind_target(920.0, 40.0, 2.0), Some(boneco.as_str()));
}

#[test]
fn vinculo_vai_e_volta_pelo_json() {
    let mut b = Board::new(1);
    let (_, c, s) = linked(&mut b);
    let mut back = Board::from_json(&b.to_json().expect("json"), 2).expect("lê");
    assert_eq!(back.arrow_targets(&s), b.arrow_targets(&s));
    let antes = ends(&back, &s);
    // A leitura do JSON pode arredondar a última casa decimal.
    assert!((antes.0[0] - ends(&b, &s).0[0]).abs() < 1e-9);
    back.translate(&c, 0.0, 400.0).expect("move");
    assert_ne!(ends(&back, &s), antes);
    let solta = b.add_arrow(vec![[0.0, 900.0], [9.0, 900.0]], Style::default());
    let json = serde_json::to_string(b.get(&solta).expect("seta")).expect("json");
    assert!(!json.contains("start") && !json.contains("end"));
}
