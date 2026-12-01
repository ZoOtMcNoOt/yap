mod support;

use std::time::Duration;

use support::{cancellation_token, owner, request_id, role_binding, source_sha};

use yap_server_orchestrator::{
    AgentPurpose, AgentRole, AgentWorkRequest, ExecutionRoute, SchedulingClass,
};

#[test]
fn every_agent_role_has_one_exact_purpose_route_and_scheduling_class() {
    let roles = [
        AgentRole::Scribe,
        AgentRole::Archivist,
        AgentRole::Student,
        AgentRole::Curator,
        AgentRole::Auditor,
        AgentRole::Librarian,
        AgentRole::Analyst,
        AgentRole::Coordinator,
    ];

    for (index, role) in roles.into_iter().enumerate() {
        let (purpose, route, class) = role_binding(role);
        AgentWorkRequest::new(
            request_id(index),
            owner("alice"),
            purpose,
            role,
            source_sha(index),
            route,
            class,
            cancellation_token(index),
            Duration::from_secs(30),
        )
        .unwrap();

        let wrong_route = match role {
            AgentRole::Scribe | AgentRole::Student => ExecutionRoute::ComplexOrchestration,
            AgentRole::Analyst => ExecutionRoute::ServerIo,
            _ => ExecutionRoute::RapidAutomation,
        };
        assert!(AgentWorkRequest::new(
            request_id(index + 20),
            owner("alice"),
            purpose,
            role,
            source_sha(index),
            wrong_route,
            class,
            cancellation_token(index + 20),
            Duration::from_secs(30),
        )
        .is_err());
    }

    AgentWorkRequest::new(
        request_id(100),
        owner("alice"),
        AgentPurpose::KnowledgeAnswer,
        AgentRole::Analyst,
        source_sha(100),
        ExecutionRoute::RapidAutomation,
        SchedulingClass::Interactive,
        cancellation_token(100),
        Duration::from_secs(30),
    )
    .unwrap();
}
