permit(principal == Role::"Coordinator", action, resource == Depot::"Delhi");
permit(principal == Role::"Volunteer", action in [Action::"claim", Action::"unclaim", Action::"receive", Action::"deliver"], resource == Depot::"Delhi");
